package com.qdischarge.clinicqueue.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.ratelimit.RateLimitFilter;
import com.qdischarge.clinicqueue.ratelimit.RateLimiterService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.List;

/**
 * Stateless, JWT-based security for the admin-only endpoints. Everything the
 * original queue.js/webhook.js exposed without auth (patient check-in, queue
 * reads, QR generation, the WhatsApp webhook) stays public; only
 * POST /api/queue/verify and PUT /api/queue/{id} require ROLE_ADMIN, exactly
 * like the original's authenticateAdmin middleware.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final AppProperties appProperties;
    private final JwtAuthFilter jwtAuthFilter;
    private final RestAuthenticationEntryPoint authenticationEntryPoint;
    private final RestAccessDeniedHandler accessDeniedHandler;
    private final RateLimiterService rateLimiterService;
    private final ObjectMapper objectMapper;

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public RateLimitFilter rateLimitFilter() {
        return new RateLimitFilter(rateLimiterService, appProperties, objectMapper);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))
                .csrf(csrf -> csrf.disable()) // stateless REST API, no cookies/session
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint(authenticationEntryPoint)
                        .accessDeniedHandler(accessDeniedHandler))
                .headers(headers -> headers
                        .contentTypeOptions(opts -> {})
                        .frameOptions(frame -> frame.sameOrigin())
                        .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true)))
                .authorizeHttpRequests(auth -> auth
                        // Public endpoints for WhatsApp WebViews
                        .requestMatchers("/api/wa/**", "/wa/**").permitAll()
                        // NOTE: JwtAuthFilter now authenticates three token kinds (ROLE_ADMIN/
                        // ROLE_PATIENT/ROLE_DOCTOR, see JwtService), so every admin-only route below
                        // must say hasRole("ADMIN") explicitly -- a bare authenticated() would also
                        // accept a valid patient or doctor token, which is not what any of these mean.
                        .requestMatchers(HttpMethod.POST, "/api/queue/verify").hasAnyRole("ADMIN", "DOCTOR")
                        .requestMatchers(HttpMethod.PUT, "/api/queue/*").hasAnyRole("ADMIN", "DOCTOR")
                        // Missed-queue admin panel: staff-only search/requeue/reject over PII.
                        .requestMatchers("/api/queue/missed", "/api/queue/missed/**").hasAnyRole("ADMIN", "DOCTOR")
                        .requestMatchers(HttpMethod.POST, "/api/queue/unfreeze/**").hasAnyRole("ADMIN", "DOCTOR")
                        // Per-phone visit history can span more than one patient's name/age -- staff-only.
                        .requestMatchers("/api/queue/history/**").hasRole("ADMIN")
                        // Hospital directory reads (location/URI/OPD hours) are public; creating,
                        // relocating a hospital, or reading/rotating its doctor join code are admin actions.
                        .requestMatchers(HttpMethod.POST, "/api/hospitals").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.PUT, "/api/hospitals/*/location").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.PUT, "/api/hospitals/*/departments/*/counters").hasRole("ADMIN")
                        .requestMatchers("/api/hospitals/*/doctor-join-code", "/api/hospitals/*/doctor-join-code/**").hasRole("ADMIN")
                        // Hospital assigns one of its doctors to a counter/department location.
                        .requestMatchers(HttpMethod.PUT, "/api/hospitals/*/doctors/*/location").hasAnyRole("ADMIN", "DOCTOR")
                        // Time-slot reads (a hospital's OPD schedule) are public; opening one is admin-only.
                        .requestMatchers(HttpMethod.POST, "/api/hospitals/*/time-slots").hasRole("ADMIN")
                        // Multi-counter admin actions (complete/miss/reassign a counter).
                        .requestMatchers("/api/counters/**").hasAnyRole("ADMIN", "DOCTOR")
                        // Admin or Doctor pushes a called-but-absent patient back in their own queue (exponential backoff).
                        .requestMatchers(HttpMethod.POST, "/api/queue/*/no-show").hasAnyRole("ADMIN", "DOCTOR")
                        // Webhook callback endpoints
                        .requestMatchers("/webhook", "/webhook/**").permitAll()
                        // Public auth endpoints: OTP (patient only), Worker ID+Password login/refresh/forgot/logout, and ABHA flows
                        .requestMatchers("/api/auth/otp/**", "/api/auth/abha/**").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/worker/login", "/api/auth/worker/refresh", "/api/auth/worker/forgot-password", "/api/auth/worker/logout").permitAll()
                        .requestMatchers("/api/auth/worker/**").hasAnyRole("ASHA", "ANM", "CHO", "ADMIN")
                        .requestMatchers("/api/asha/voice-models/**").permitAll()
                        // Staff admin login
                        .requestMatchers(HttpMethod.POST, "/api/queue/login").permitAll()
                        // Public queue display & booking queries
                        .requestMatchers(HttpMethod.GET, "/api/queue", "/api/queue/current", "/api/queue/position/**", "/api/queue/token/**", "/api/queue/travel-range", "/api/queue/frozen", "/api/queue/qr/**", "/api/queue/timing-tick").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/queue", "/api/queue/*/location", "/api/queue/timing-tick").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/hospitals", "/api/hospitals/*", "/api/hospitals/*/departments", "/api/hospitals/*/time-slots").permitAll()
                        .requestMatchers("/api/location/**").permitAll()
                        // Doctor registration/login prove identity via OTP (see OtpController), not a
                        // doctor JWT yet -- everything else a doctor does needs the token that returns.
                        .requestMatchers(HttpMethod.POST, "/api/doctors/register", "/api/doctors/login").permitAll()
                        .requestMatchers("/api/doctors/**").hasRole("DOCTOR")
                        // Blood Connect donor registration and contact requests are bound to the PATIENT JWT subject.
                        .requestMatchers("/api/blood-connect/**").hasRole("PATIENT")
                        // Patient self-service requires PATIENT token
                        // Doctor QR access codes are looked up/claimed by code, not phone.
                        .requestMatchers("/api/patients/public/access/**").permitAll()
                        // Phone-keyed lookups need a login; CurrentUser#resolveReadablePhone pins
                        // PATIENT callers to their own number.
                        .requestMatchers("/api/patients/public/**").hasAnyRole("PATIENT", "DOCTOR", "ADMIN")
                        .requestMatchers("/api/patients/**").hasRole("PATIENT")
                        // Family Unit management (public lookup for booking flow, full management requires PATIENT)
                        .requestMatchers(HttpMethod.GET, "/api/family/public/members").hasAnyRole("PATIENT", "DOCTOR", "ADMIN")
                        .requestMatchers("/api/family/**").hasRole("PATIENT")
                        // Course & Clinical Records
                        .requestMatchers("/api/courses/patient").hasRole("PATIENT")
                        .requestMatchers("/api/courses/public/patient").hasAnyRole("PATIENT", "DOCTOR", "ADMIN")
                        .requestMatchers("/api/courses/public/**").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/courses/**").hasRole("DOCTOR")
                        .requestMatchers(HttpMethod.GET, "/api/courses/**").hasAnyRole("DOCTOR", "PATIENT", "ADMIN")
                        // Referral Engine
                        .requestMatchers("/api/referrals/patient").hasRole("PATIENT")
                        .requestMatchers("/api/referrals/public/patient").hasAnyRole("PATIENT", "DOCTOR", "ADMIN")
                        .requestMatchers("/api/referrals/public/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/referrals/*/qr").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/referrals/**").hasRole("DOCTOR")
                        .requestMatchers(HttpMethod.GET, "/api/referrals/**").hasAnyRole("DOCTOR", "PATIENT", "ADMIN")
                        // ASHA worker & community workflows
                        // Worker onboarding & password resets are CHO/ADMIN-managed (no mobile self-registration)
                        .requestMatchers(HttpMethod.POST, "/api/asha/register", "/api/anm/register").hasAnyRole("CHO", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/asha/workers/*/reset-password").hasAnyRole("CHO", "ADMIN")
                        // CHO sector referral validation: verified CHO token (or ADMIN) only
                        .requestMatchers("/api/asha/cho/**").hasAnyRole("CHO", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/asha/referrals/*/approve").hasAnyRole("CHO", "ADMIN")
                        // Offline sync & field-worker APIs: OTP-verified worker tokens (no PATIENT, no anonymous)
                        .requestMatchers("/api/sync/**", "/api/followups/simulate-missed-referral").hasAnyRole("ASHA", "ANM", "CHO", "ADMIN")
                        .requestMatchers("/api/anm/**").hasAnyRole("ANM", "CHO", "ADMIN")
                        .requestMatchers("/api/asha/**", "/api/surveys/**", "/api/followups/**").hasAnyRole("ASHA", "ANM", "CHO", "ADMIN", "DOCTOR")
                        // Cross-sector oversight (read-only): system administrators only
                        .requestMatchers("/api/cho/**").hasRole("ADMIN")
                        // MBMC Public Health Administrative Web Panel
                        .requestMatchers(HttpMethod.POST, "/api/mbmc/auth/login").permitAll()
                        .requestMatchers("/api/mbmc/**").hasAnyRole("ADMIN", "CHO", "ANM", "MBMC_STAFF")
                        // Test seeding endpoints accessible to ADMIN and DOCTOR
                        // Gated by app.demo-mode + demo phone list inside TestEnvironmentController.
                        .requestMatchers("/api/test/queue/inject").hasAnyRole("DOCTOR", "ADMIN")
                        .requestMatchers("/api/test/**").permitAll()
                        // Drugs & ABDM open/utility APIs
                        .requestMatchers("/api/drugs/**").permitAll()
                        .requestMatchers("/api/abdm/check-address", "/api/abdm/status", "/api/abdm/kyc/**", "/api/abdm/enroll/**", "/api/abdm/callback", "/api/abdm/consent/**", "/api/abdm/patients/**").permitAll()
                        .requestMatchers("/api/abdm/**").hasAnyRole("DOCTOR", "PATIENT", "ADMIN")
                        .requestMatchers("/actuator/health/**", "/actuator/info").permitAll()
                        .requestMatchers("/actuator/**").hasRole("ADMIN")
                        .requestMatchers("/", "/index.html", "/assets/**", "/favicon.ico", "/asha/**", "/static/**").permitAll()
                        .anyRequest().authenticated())
                .addFilterBefore(rateLimitFilter(), UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        List<String> origins = Arrays.stream(appProperties.getAllowedOrigins().split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
        configuration.setAllowedOrigins(origins);
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "HEAD"));
        configuration.setAllowedHeaders(List.of("*"));
        configuration.setExposedHeaders(List.of("*"));
        configuration.setAllowCredentials(false);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }
}
