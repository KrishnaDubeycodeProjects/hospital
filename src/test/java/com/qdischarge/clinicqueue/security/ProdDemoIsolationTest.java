package com.qdischarge.clinicqueue.security;

import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.config.DemoDataSeeder;
import com.qdischarge.clinicqueue.service.HospitalDepartmentService;
import com.qdischarge.clinicqueue.service.HospitalService;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Verifies demo vs production isolation:
 * - demoMode and allowHeaderIdentity default to false
 * - prod profile + demoMode=true fails startup cleanly
 * - prod profile + allowHeaderIdentity=true fails startup cleanly
 * - DemoDataSeeder skips seeding when demoMode=false
 * - application.yml, application-demo.yml, and application-prod.yml have expected settings
 */
class ProdDemoIsolationTest {

    @Test
    void appPropertiesDefaultsToDemoModeDisabledAndHeaderIdentityDisabled() {
        AppProperties props = new AppProperties();
        assertFalse(props.isDemoMode(), "app.demo-mode must default to false");
        assertFalse(props.isAllowHeaderIdentity(), "app.allow-header-identity must default to false");
    }

    @Test
    void startupGuardRejectsDemoModeWhenProdProfileIsActive() {
        AppProperties props = new AppProperties();
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("prod");
        props.setEnvironment(env);
        props.setDemoMode(true);
        props.setMetaAccessToken("token");
        props.setJwtSecret("secret-012345678901234567890123456789");
        props.setWebhookVerifyToken("verify");

        IllegalStateException ex = assertThrows(IllegalStateException.class, props::validateSecrets);
        assertTrue(ex.getMessage().contains("demo-mode") && ex.getMessage().contains("prod"), ex.getMessage());
    }

    @Test
    void startupGuardRejectsProdCombinedWithDemoProfile() {
        AppProperties props = new AppProperties();
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("prod", "demo");
        props.setEnvironment(env);
        props.setDemoMode(true);
        props.setMetaAccessToken("token");
        props.setJwtSecret("secret-012345678901234567890123456789");
        props.setWebhookVerifyToken("verify");

        assertThrows(IllegalStateException.class, props::validateSecrets);
    }

    @Test
    void startupGuardRejectsHeaderIdentityWhenProdProfileIsActive() {
        AppProperties props = new AppProperties();
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("prod");
        props.setEnvironment(env);
        props.setDemoMode(false);
        props.setAllowHeaderIdentity(true);
        props.setMetaAccessToken("token");
        props.setJwtSecret("secret-012345678901234567890123456789");
        props.setWebhookVerifyToken("verify");

        IllegalStateException ex = assertThrows(IllegalStateException.class, props::validateSecrets);
        assertTrue(ex.getMessage().contains("allow-header-identity"), ex.getMessage());
    }

    @Test
    void startupGuardAllowsValidProdConfigAndAllowsDemoModeInDemoProfile() {
        AppProperties prodProps = new AppProperties();
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        prodProps.setEnvironment(prodEnv);
        prodProps.setDemoMode(false);
        prodProps.setAllowHeaderIdentity(false);
        prodProps.setMetaAccessToken("token");
        prodProps.setJwtSecret("secret-012345678901234567890123456789");
        prodProps.setWebhookVerifyToken("verify");
        assertDoesNotThrow(prodProps::validateSecrets);

        AppProperties demoProps = new AppProperties();
        MockEnvironment demoEnv = new MockEnvironment();
        demoEnv.setActiveProfiles("demo");
        demoProps.setEnvironment(demoEnv);
        demoProps.setDemoMode(true);
        assertDoesNotThrow(demoProps::validateSecrets);
    }

    @Test
    void demoDataSeederDoesNothingWhenDemoModeIsFalse() {
        NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
        AppProperties props = new AppProperties();
        props.setDemoMode(false);
        DemoDataSeeder seeder = new DemoDataSeeder(
                jdbc,
                mock(HospitalService.class),
                mock(HospitalDepartmentService.class),
                mock(PasswordEncoder.class),
                props);

        seeder.run(new DefaultApplicationArguments());
        verifyNoInteractions(jdbc);
    }

    @Test
    void profileYamlFilesEnforceExpectedDemoAndProdDefaults() throws Exception {
        String baseYml = new String(new ClassPathResource("application.yml").getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        String demoYml = new String(new ClassPathResource("application-demo.yml").getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        String prodYml = new String(new ClassPathResource("application-prod.yml").getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertTrue(baseYml.contains("demo-mode: ${DEMO_MODE:false}"), "application.yml must default demo-mode to false");
        assertTrue(demoYml.contains("demo-mode: true"), "application-demo.yml must enable demo-mode");
        assertTrue(prodYml.contains("demo-mode: false"), "application-prod.yml must strictly disable demo-mode");
        assertTrue(prodYml.contains("allow-header-identity: false"), "application-prod.yml must disable header identity");
    }
}
