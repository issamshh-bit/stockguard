package io.stockguard;

import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.session.data.redis.config.annotation.web.http.EnableRedisHttpSession;
import org.springframework.session.web.http.DefaultCookieSerializer;

@Configuration
class Security {
    @Bean PasswordEncoder passwordEncoder(){ return new BCryptPasswordEncoder(); }
    @Bean UserDetailsService users(JdbcClient db) {
        return name -> db.sql("select username,hash,role from accounts where username=:n").param("n",name)
            .query((r,i) -> User.withUsername(r.getString(1)).password(r.getString(2)).roles(r.getString(3)).build())
            .optional().orElseThrow(() -> new UsernameNotFoundException(name));
    }
    @Bean ApplicationRunner seed(JdbcClient db, PasswordEncoder encoder, Environment env) {
        return args -> {
            for(var role : new String[]{"MANAGER","OPERATOR"}) {
                var password=env.getProperty("STOCK_"+role+"_PASSWORD");
                if(password==null || password.isBlank()) continue;
                if(password.length()<12 || password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>72) throw new IllegalArgumentException("Account password must have at least 12 characters and no more than 72 UTF-8 bytes");
                db.sql("insert into accounts(username,hash,role) values (:u,:p,:r) on conflict do nothing")
                    .param("u",role.toLowerCase(java.util.Locale.ROOT)).param("p",encoder.encode(password)).param("r",role).update();
            }
        };
    }
    @Bean SecurityFilterChain filter(HttpSecurity http) throws Exception {
        return http.authorizeHttpRequests(a -> a
            .requestMatchers("/api/csrf","/api/login","/actuator/health","/actuator/health/**","/actuator/prometheus").permitAll()
            .requestMatchers(HttpMethod.POST,"/api/products","/api/products/*/replenish").hasRole("MANAGER")
            .requestMatchers("/api/**").hasAnyRole("MANAGER","OPERATOR").anyRequest().denyAll())
            .formLogin(f -> f.loginProcessingUrl("/api/login").successHandler((q,r,a)->r.setStatus(204)).failureHandler((q,r,e)->error(r,401,"Identifiants incorrects.")))
            .logout(l -> l.logoutUrl("/api/logout").logoutSuccessHandler((q,r,a)->r.setStatus(204)))
            .exceptionHandling(e -> e.authenticationEntryPoint((q,r,x)->error(r,401,"Connexion requise.")).accessDeniedHandler((q,r,x)->error(r,403,"Accès refusé ou session expirée.")))
            .build();
    }
    private static void error(jakarta.servlet.http.HttpServletResponse r,int code,String detail) throws java.io.IOException {
        r.setStatus(code);r.setContentType("application/problem+json;charset=UTF-8");
        r.getWriter().write("{\"status\":"+code+",\"detail\":\""+detail+"\"}");
    }
}
@Configuration
@Profile("scaled")
@EnableRedisHttpSession
class SharedSessions {
    @Bean DefaultCookieSerializer cookieSerializer(Environment e) {
        var c=new DefaultCookieSerializer();
        c.setUseSecureCookie(e.getProperty("COOKIE_SECURE",Boolean.class,false));c.setUseHttpOnlyCookie(true);c.setSameSite("Lax");return c;
    }
}
