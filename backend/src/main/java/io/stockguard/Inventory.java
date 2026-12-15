package io.stockguard;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

record Product(UUID id,String sku,String name,long available) {}
record Reservation(UUID id,UUID productId,String sku,int quantity,String status,OffsetDateTime expiresAt,OffsetDateTime createdAt) {}
record Movement(long id,UUID productId,String sku,String type,int quantity,String actor,OffsetDateTime createdAt) {}
record NewProduct(@NotBlank @Pattern(regexp="[A-Za-z0-9._-]{1,60}") String sku,@NotBlank @Size(max=120) String name,@Min(0) @Max(1000000) int quantity){}
record Quantity(@Min(1) @Max(1000000) int quantity){}
record NewReservation(@NotNull UUID productId,@Min(1) @Max(1000000) int quantity){}
record Identity(String username,String role){}
record Csrf(String headerName,String token){}

@RestController
@RequestMapping("/api")
class InventoryController {
    private final Inventory inventory;
    private final ProductDetails details;
    InventoryController(Inventory inventory,ProductDetails details){this.inventory=inventory;this.details=details;}
    @GetMapping("/csrf") Csrf csrf(CsrfToken token){return new Csrf(token.getHeaderName(),token.getToken());}
    @GetMapping("/me") Identity me(Authentication a){
        return new Identity(a.getName(),a.getAuthorities().iterator().next().getAuthority().substring(5));
    }
    @GetMapping("/products") List<Product> products(){return inventory.products();}
    @GetMapping("/products/{id}") Product detail(@PathVariable UUID id){return details.live(id);}
    @PostMapping("/products") @ResponseStatus(HttpStatus.CREATED)
    Product create(@Valid @RequestBody NewProduct p,Authentication a){return inventory.create(p,a.getName());}
    @PostMapping("/products/{id}/replenish")
    Product replenish(@PathVariable UUID id,@Valid @RequestBody Quantity q,Authentication a){return inventory.replenish(id,q.quantity(),a.getName());}
    @GetMapping("/reservations") List<Reservation> reservations(){return inventory.reservations();}
    @PostMapping("/reservations") @ResponseStatus(HttpStatus.CREATED)
    Reservation reserve(@Valid @RequestBody NewReservation n,Authentication a){return inventory.reserve(n,a.getName());}
    @PostMapping("/reservations/{id}/confirm") Reservation confirm(@PathVariable UUID id,Authentication a){return inventory.change(id,"CONFIRMED",a.getName());}
    @PostMapping("/reservations/{id}/cancel") Reservation cancel(@PathVariable UUID id,Authentication a){return inventory.change(id,"CANCELLED",a.getName());}
    @GetMapping("/movements") List<Movement> movements(@RequestParam(name="productId",required=false) UUID productId){return inventory.movements(productId);}
}

@Service
class Inventory {
    private static final String RES="select r.id,r.product_id,p.sku,r.quantity,r.status,r.expires_at,r.created_at from reservations r join products p on p.id=r.product_id ";
    private static final RowMapper<Reservation> RR=(r,i)->new Reservation(r.getObject(1,UUID.class),r.getObject(2,UUID.class),r.getString(3),r.getInt(4),r.getString(5),r.getObject(6,OffsetDateTime.class),r.getObject(7,OffsetDateTime.class));
    private static final RowMapper<Product> PR=(r,i)->new Product(r.getObject(1,UUID.class),r.getString(2),r.getString(3),r.getLong(4));
    private final JdbcClient db;
    private final int ttl;
    Inventory(JdbcClient db,@Value("${stock.ttl-seconds:900}") int ttl){this.db=db;if(ttl<1||ttl>86400)throw new IllegalArgumentException("Invalid stock TTL");this.ttl=ttl;}

    List<Product> products(){return db.sql("select id,sku,name,available from products order by sku").query(PR).list();}
    List<Reservation> reservations(){return db.sql(RES+"order by r.created_at desc,r.id limit 250").query(RR).list();}
    List<Movement> movements(UUID productId){
        var query=db.sql("select m.id,m.product_id,p.sku,m.type,m.quantity,m.actor,m.created_at from movements m join products p on p.id=m.product_id "
            +(productId==null?"":"where m.product_id=:productId ")+"order by m.id desc limit 250");
        if(productId!=null)query=query.param("productId",productId);
        return query
            .query((r,i)->new Movement(r.getLong(1),r.getObject(2,UUID.class),r.getString(3),r.getString(4),r.getInt(5),r.getString(6),r.getObject(7,OffsetDateTime.class))).list();
    }
    private Product product(UUID id){
        return db.sql("select id,sku,name,available from products where id=:id").param("id",id).query(PR).optional().orElseThrow(()->missing("Produit introuvable."));
    }
    private Reservation reservation(UUID id){
        return db.sql(RES+"where r.id=:id").param("id",id).query(RR).optional().orElseThrow(()->missing("Réservation introuvable."));
    }
    @Transactional public Product create(NewProduct in,String actor){
        UUID id=UUID.randomUUID();
        int n=db.sql("insert into products(id,sku,name,available) values(:id,:sku,:name,:q) on conflict(sku) do nothing")
            .param("id",id).param("sku",in.sku().toUpperCase(Locale.ROOT)).param("name",in.name().strip()).param("q",in.quantity()).update();
        if(n==0)throw conflict("Ce SKU existe déjà.");
        if(in.quantity()>0) audit(id,"REPLENISHED",in.quantity(),actor);
        return product(id);
    }
    @Transactional public Product replenish(UUID id,int qty,String actor){
        product(id);
        int n=db.sql("update products set available=available+:q where id=:id").param("q",qty).param("id",id).update();
        if(n==0)throw conflict("Capacité de stock dépassée.");
        audit(id,"REPLENISHED",qty,actor);return product(id);
    }
    @Transactional public Reservation reserve(NewReservation in,String actor){
        int n=db.sql("update products set available=available-:q where id=:id and available>=:q")
            .param("q",in.quantity()).param("id",in.productId()).update();
        if(n==0){product(in.productId());throw conflict("Stock insuffisant.");}
        UUID id=UUID.randomUUID();
        db.sql("insert into reservations(id,product_id,quantity,status,expires_at,actor) values(:id,:p,:q,'PENDING',clock_timestamp()+make_interval(secs=>:ttl),:a)")
            .param("id",id).param("p",in.productId()).param("q",in.quantity()).param("ttl",ttl).param("a",actor).update();
        audit(in.productId(),"RESERVED",in.quantity(),actor);return reservation(id);
    }
    @Transactional public Reservation change(UUID id,String target,String actor){
        Reservation before=reservation(id);
        int n=db.sql("update reservations set status=:s where id=:id and status='PENDING' and expires_at>clock_timestamp()")
            .param("s",target).param("id",id).update();
        if(n==0)throw conflict("La réservation n’est plus active.");
        if(target.equals("CANCELLED"))restore(before);
        audit(before.productId(),target,before.quantity(),actor);return reservation(id);
    }
    List<UUID> overdue(){
        return db.sql("select id from reservations where status='PENDING' and expires_at<=clock_timestamp() order by expires_at limit 100").query(UUID.class).list();
    }
    @Transactional public boolean expire(UUID id){
        int n=db.sql("update reservations set status='EXPIRED' where id=:id and status='PENDING' and expires_at<=clock_timestamp()")
            .param("id",id).update();
        if(n==0)return false;
        Reservation r=reservation(id);restore(r);audit(r.productId(),"EXPIRED",r.quantity(),"system");return true;
    }
    private void restore(Reservation r){db.sql("update products set available=available+:q where id=:id")
        .param("q",r.quantity()).param("id",r.productId()).update();}
    private void audit(UUID id,String type,int qty,String actor){
        db.sql("insert into movements(product_id,type,quantity,actor) values(:id,:t,:q,:a)")
            .param("id",id).param("t",type).param("q",qty).param("a",actor).update();
    }
    private static ResponseStatusException conflict(String msg){return new ResponseStatusException(HttpStatus.CONFLICT,msg);}
    private static ResponseStatusException missing(String msg){return new ResponseStatusException(HttpStatus.NOT_FOUND,msg);}
}
@Service
class Expirer {
    private final Inventory inventory;
    Expirer(Inventory i){this.inventory=i;}
    @Scheduled(fixedDelayString="${stock.expiry-poll-ms:5000}")
    void poll(){for(UUID id:inventory.overdue())inventory.expire(id);}
}
