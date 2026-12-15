package io.stockguard;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
public class LocalPostgres {
    public static void main(String[] args) throws Exception {
        try(var pg=EmbeddedPostgres.builder().setServerConfig("unix_socket_directories","").start()) {
            System.out.println("STOCKGUARD_DB_URL="+pg.getJdbcUrl("postgres","postgres"));
            new java.util.concurrent.CountDownLatch(1).await();
        }
    }
}
