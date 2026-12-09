package com.jansamvaad.asha.config;

import com.jansamvaad.asha.security.JwtAuthFilter;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Security config for the ASHA backend.
 * ASHA workers authenticate via the main backend's OTP system (same JWT_SECRET).
 * This backend just validates existing tokens.
 */
@Configuration
@EnableWebSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final JwtAuthFilter jwtAuthFilter;
    private final AppProperties appProperties;

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .cors(cors -> cors.configurationSource(corsConfigurationSource()))
            .csrf(csrf -> csrf.disable())
            .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .exceptionHandling(ex -> ex
                .authenticationEntryPoint((request, response, authException) -> {
                    response.setStatus(401);
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("success", false);
                    body.put("message", "Unauthorized. Token is missing or invalid.");
                    new com.fasterxml.jackson.databind.ObjectMapper().writeValue(response.getWriter(), body);
                })
                .accessDeniedHandler((request, response, accessDeniedException) -> {
                    response.setStatus(403);
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("success", false);
                    body.put("message", "Forbidden. Insufficient privileges.");
                    new com.fasterxml.jackson.databind.ObjectMapper().writeValue(response.getWriter(), body);
                }))
            .headers(headers -> headers
                .contentTypeOptions(opts -> {})
                .frameOptions(frame -> frame.sameOrigin())
                .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true)))
            .authorizeHttpRequests(auth -> auth
                // Health probe
                .requestMatchers("/actuator/health/**").permitAll()

                // Worker onboarding restricted to CHO / ADMIN (no anonymous self-registration)
                .requestMatchers(HttpMethod.POST, "/api/asha/register", "/api/anm/register").hasAnyRole("CHO", "ADMIN")

                // Field-worker endpoints: verified ASHA / ANM / CHO / ADMIN tokens only (no PATIENT/anonymous)
                .requestMatchers("/api/sync/**").hasAnyRole("ASHA", "ANM", "CHO", "ADMIN")
                .requestMatchers("/api/anm/**").hasAnyRole("ANM", "CHO", "ADMIN")
                .requestMatchers("/api/asha/**", "/api/surveys/**", "/api/followups/**", "/api/send/**")
                    .hasAnyRole("ASHA", "ANM", "CHO", "ADMIN")

                // CHO analytics: CHO or ADMIN only
                .requestMatchers("/api/cho/**").hasAnyRole("CHO", "ADMIN")

                .anyRequest().authenticated())
            .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();
        String rawOrigins = appProperties.getAllowedOrigins();
        List<String> origins = rawOrigins == null ? List.of() : Arrays.stream(rawOrigins.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty() && !"*".equals(s))
                .toList();
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"));
        config.setAllowedHeaders(List.of("*"));
        config.setExposedHeaders(List.of("*"));
        config.setAllowCredentials(false);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
