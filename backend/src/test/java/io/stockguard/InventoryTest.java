package io.stockguard;
import static org.assertj.core.api.Assertions.assertThat;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.io.IOException;
import com.fasterxml.jackson.databind.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"STOCK_MANAGER_PASSWORD=test-manager-pass","STOCK_OPERATOR_PASSWORD=test-operator-pass","stock.expiry-poll-ms=3600000"})
class InventoryTest {
    static final EmbeddedPostgres PG=pg();
    static final ObjectMapper JSON=new ObjectMapper();
    @LocalServerPort int port;
    @Autowired Inventory inventory;
    @Autowired JdbcClient db;
    static EmbeddedPostgres pg(){
        try{return EmbeddedPostgres.builder().setServerConfig("unix_socket_directories","").start();}catch(IOException e){throw new ExceptionInInitializerError(e);}
    }
    @AfterAll static void close() throws IOException{PG.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->PG.getJdbcUrl("postgres","postgres"));r.add("spring.datasource.username",()->"postgres");
    }
    class Session {
        final HttpClient http=HttpClient.newBuilder().cookieHandler(new CookieManager()).connectTimeout(Duration.ofSeconds(5)).build();
        String header, token;
        Session(String role) throws Exception{
            csrf();
            assertThat(send("POST","/api/login","username="+role+"&password=test-"+role+"-pass","application/x-www-form-urlencoded").statusCode()).isEqualTo(204);
            csrf();
        }
        void csrf() throws Exception{
            var b=body(send("GET","/api/csrf",null,null));header=b.get("headerName").asText();token=b.get("token").asText();
        }
        HttpRequest request(String method,String path,String body,String contentType){
            var b=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).timeout(Duration.ofSeconds(8));
            if(contentType!=null)b.header("Content-Type",contentType);
            if(header!=null)b.header(header,token);
            return b.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(body)).build();
        }
        HttpResponse<String> send(String method,String path,String body,String contentType) throws Exception{
            return http.send(request(method,path,body,contentType),HttpResponse.BodyHandlers.ofString());
        }
        HttpResponse<String> post(String path,String json) throws Exception{return send("POST",path,json,"application/json");}
        JsonNode get(String path) throws Exception{return body(send("GET",path,null,null));}
    }
    static JsonNode body(HttpResponse<String> r) throws Exception{return JSON.readTree(r.body());}
    UUID product(int stock)throws Exception{
        Session s=new Session("manager");
        var response=s.post("/api/products",JSON.createObjectNode().put("sku",UUID.randomUUID().toString()).put("name","Clavier").put("quantity",stock).toString());
        assertThat(response.statusCode()).isEqualTo(201);
        return UUID.fromString(body(response).get("id").asText());
    }
    String reserve(UUID id){return JSON.createObjectNode().put("productId",id.toString()).put("quantity",1).toString();}
    int available(UUID id){return db.sql("select available from products where id=:id").param("id",id).query(Integer.class).single();}
    @Test void simultaneousReservationsCannotOversell() throws Exception{
        UUID id=product(1);Session a=new Session("operator"),b=new Session("operator");
        var x=a.http.sendAsync(a.request("POST","/api/reservations",reserve(id),"application/json"),HttpResponse.BodyHandlers.ofString());
        var y=b.http.sendAsync(b.request("POST","/api/reservations",reserve(id),"application/json"),HttpResponse.BodyHandlers.ofString());
        assertThat(new int[]{x.get(10,TimeUnit.SECONDS).statusCode(),y.get(10,TimeUnit.SECONDS).statusCode()}).containsExactlyInAnyOrder(201,409);
        assertThat(available(id)).isZero();
        assertThat(db.sql("select count(*) from movements where product_id=:id and type='RESERVED'").param("id",id).query(Long.class).single()).isEqualTo(1L);
    }
    @Test void cancellationAndExpiryRestoreAtMostOnce() throws Exception{
        UUID p=product(1);Session s=new Session("operator");
        String r=body(s.post("/api/reservations",reserve(p))).get("id").asText();
        assertThat(s.post("/api/reservations/"+r+"/cancel",null).statusCode()).isEqualTo(200);
        assertThat(s.post("/api/reservations/"+r+"/cancel",null).statusCode()).isEqualTo(409);
        assertThat(available(p)).isEqualTo(1);
        UUID id=UUID.fromString(body(s.post("/api/reservations",reserve(p))).get("id").asText());
        db.sql("update reservations set expires_at=clock_timestamp()-interval '1 second' where id=:id").param("id",id).update();
        assertThat(s.post("/api/reservations/"+id+"/confirm",null).statusCode()).isEqualTo(409);
        assertThat(inventory.expire(id)).isTrue();
        assertThat(inventory.expire(id)).isFalse();
        assertThat(available(p)).isEqualTo(1);
    }
    @Test void confirmDoesNotReturnStock() throws Exception{
        UUID p=product(1);Session s=new Session("operator");
        String r=body(s.post("/api/reservations",reserve(p))).get("id").asText();
        assertThat(s.post("/api/reservations/"+r+"/confirm",null).statusCode()).isEqualTo(200);
        assertThat(s.post("/api/reservations/"+r+"/cancel",null).statusCode()).isEqualTo(409);
        assertThat(available(p)).isZero();
    }
    @Test void enforcesCsrfAndPermissions() throws Exception{
        UUID p=product(0);Session s=new Session("operator");
        assertThat(s.get("/api/me").get("role").asText()).isEqualTo("OPERATOR");
        assertThat(s.post("/api/products/"+p+"/replenish","{\"quantity\":1}").statusCode()).isEqualTo(403);
        var manager=new Session("manager");
        manager.header=null;
        assertThat(manager.post("/api/products/"+p+"/replenish","{\"quantity\":1}").statusCode()).isEqualTo(403);
        manager.csrf();assertThat(manager.post("/api/products/"+p+"/replenish","{\"quantity\":1}").statusCode()).isEqualTo(200);
        assertThat(available(p)).isEqualTo(1);
    }
}
