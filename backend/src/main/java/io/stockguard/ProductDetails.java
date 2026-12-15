package io.stockguard;
import java.time.Duration;
import java.util.UUID;
import org.springframework.cache.annotation.*;
import org.springframework.context.annotation.*;
import org.springframework.data.redis.cache.*;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.serializer.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

record CatalogDetails(String sku,String name) {}

@Service
class Catalog {
    final JdbcClient db;
    Catalog(JdbcClient db){this.db=db;}
    @Cacheable("catalog")
    public CatalogDetails read(UUID id){
        return db.sql("select sku,name from products where id=:id").param("id",id)
            .query((r,i)->new CatalogDetails(r.getString(1),r.getString(2))).optional()
            .orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Produit introuvable."));
    }
}
@Service
class ProductDetails {
    final JdbcClient db;
    final Catalog catalog;
    ProductDetails(JdbcClient db,Catalog catalog){this.db=db;this.catalog=catalog;}
    Product live(UUID id){
        var info=catalog.read(id);
        long available=db.sql("select available from products where id=:id").param("id",id).query(Long.class).single();
        return new Product(id,info.sku(),info.name(),available);
    }
}
@Configuration
@EnableCaching
@Profile("scaled")
class RedisCatalog {
    @Bean RedisCacheManager cacheManager(RedisConnectionFactory factory){
        var config=RedisCacheConfiguration.defaultCacheConfig()
          .computePrefixWith(name->"stockguard:v1:"+name+":"+":")
          .entryTtl(Duration.ofMinutes(5)).disableCachingNullValues()
          .serializeValuesWith(RedisSerializationContext.SerializationPair.fromSerializer(new Jackson2JsonRedisSerializer<>(CatalogDetails.class)));
        return RedisCacheManager.builder(factory).cacheDefaults(config).build();
    }
}
