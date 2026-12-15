package io.stockguard;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;
@SpringBootApplication(excludeName="org.springframework.boot.autoconfigure.session.SessionAutoConfiguration")
@EnableScheduling
public class Application {
    public static void main(String[] args) { SpringApplication.run(Application.class,args); }
}
