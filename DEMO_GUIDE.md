# AarogyaFlow Demo vs. Production Guide

This guide explains how to run the backend safely in **demo / live-presentation** mode (`demo` profile) versus **production** mode (`prod` profile), and documents the security guarantees enforced at startup and runtime.

---

## 1. Spring Profiles (`demo` vs `prod`)

| Setting | Default (`application.yml`) | Demo Profile (`application-demo.yml`) | Production Profile (`application-prod.yml`) |
| --- | --- | --- | --- |
| `app.demo-mode` | `${DEMO_MODE:false}` (`false`) | `true` | `false` (strict) |
| `app.allow-header-identity` | `${ALLOW_HEADER_IDENTITY:false}` | `${ALLOW_HEADER_IDENTITY:false}` | `false` (strict) |
| `app.abdm-mock-mode` | `${ABDM_MOCK_MODE:false}` | `${ABDM_MOCK_MODE:false}` | `false` (strict) |
| `app.otp-provider` | `${OTP_PROVIDER:log}` | `${OTP_PROVIDER:log}` | `${OTP_PROVIDER:twilio}` |
| `DemoDataSeeder` | Skipped (`demo-mode=false`) | Runs (`@Profile("!prod")` + `demo-mode=true`) | Disabled (`@Profile("!prod")`) |
| `WorkerAuthService` demo seeding | Skipped (`demo-mode=false`) | Seeds missing demo worker IDs/hashes | Skipped |
| `/api/test/**` endpoints | Returns `404` | Enabled for configured `demo-phones` | Returns `404` |

### Startup Safety Guard (`AppProperties#validateSecrets`)
If the `prod` (or `production`) Spring profile is active AND `app.demo-mode` is `true` (or `app.allow-header-identity` is `true`), startup **fails immediately** with an `IllegalStateException`. Production deployments also require `META_ACCESS_TOKEN`, `JWT_SECRET`, and `WEBHOOK_VERIFY_TOKEN`.

---

## 2. Starting the Backend

### Live Presentation / Demo Mode
Use the `demo` profile so `DemoDataSeeder`, fixed test OTP (`123456` for configured `demo-phones`), and `/api/test/**` demo helpers are active:

```powershell
$env:SPRING_PROFILES_ACTIVE = "demo"
mvn spring-boot:run
```

Or with a built JAR:

```bash
SPRING_PROFILES_ACTIVE=demo java -jar target/clinic-queue-backend-1.0.0.jar
```

### Production Mode (and AWS Lambda via `deploy_lambda.py`)
`deploy_lambda.py` automatically sets `SPRING_PROFILES_ACTIVE=prod` on the AWS Lambda function. In `prod`:
- `app.demo-mode` is strictly `false`.
- `DemoDataSeeder` and `seedDemoWorkerCredentials()` do **not** run.
- `/api/test/**` endpoints return `404 Not Found` and never expose demo credentials.
- Make sure `.env` does **not** force `APP_DEMO_MODE=true` or `ALLOW_HEADER_IDENTITY=true` when deploying with `SPRING_PROFILES_ACTIVE=prod`.

To run locally in production mode:

```bash
SPRING_PROFILES_ACTIVE=prod \
JWT_SECRET=... \
META_ACCESS_TOKEN=... \
WEBHOOK_VERIFY_TOKEN=... \
java -jar target/clinic-queue-backend-1.0.0.jar
```

---

## 3. Preserved Presentation Accounts in Supabase

Existing field-worker accounts stored in Supabase (`clinicqueue.asha_workers` and `clinicqueue.cho_officers`) authenticate directly against their stored BCrypt `password_hash` via `POST /api/auth/worker/login` in **both** `demo` and `prod` modes—no demo seeding is required at startup for existing DB accounts:

| Worker ID | Role | Name | Password |
| --- | --- | --- | --- |
| `ASHA-3210` | `ASHA` | Sunita Devi | `Asha@2026` |
| `ASHA-3209` | `ASHA` | Kavita Shinde | `Asha@2026` |
| `ANM-3211` | `ANM` | Rekha Sharma | `Asha@2026` |
| `CHO-2222` | `CHO` | Dr. Ananya Verma | `Asha@2026` |

*(Do not delete, rename, deactivate, or reset these accounts prior to live presentation.)*

---

## 4. Security Controls Enforced

1. **Refresh-Token Device Binding (`WorkerAuthService#refresh`)**:
   - `login()` binds `deviceId` (when provided) to `clinicqueue.worker_refresh_tokens.device_id`.
   - When a refresh token has a non-blank bound `device_id`, `refresh()` requires an exact matching `deviceId`. Mismatched or missing `deviceId` revokes the token immediately and returns HTTP `401` (`"Session is bound to another device. Please sign in again."`).
2. **Fail-Closed GPS Location Validation (`SyncService`)**:
   - Any DB lookup error during location validation fails closed with `LOCATION_VALIDATION_UNAVAILABLE`.
   - Both existing-family edits and new-family creations with GPS/building coordinates require finite coordinates, finite accuracy `<= 100m` (`LOCATION_ACCURACY_POOR` when missing/poor), and a valid `capturedAt` within 7 days and `<= 5 minutes` future clock skew (`LOCATION_EVIDENCE_STALE`).
   - Edits to families with saved GPS coordinates must fall within `50m` (`LOCATION_OUT_OF_RANGE`).
3. **Standalone `asha-backend/` Hardening**:
   - Removed unauthenticated header-identity bypass (`X-ASHA-Phone` / `X-ANM-Phone` / `X-User-Role`) from `JwtAuthFilter`.
   - Removed hardcoded `"9876543210"` fallback and `PATIENT`/`DOCTOR` trust from `CurrentUser` (throws `401` when unauthenticated).
   - Restricted `/api/asha/register` and `/api/anm/register` to `CHO` / `ADMIN`, removed `PATIENT` from worker/sync/survey/follow-up routes, and changed `.anyRequest().permitAll()` to `.anyRequest().authenticated()`.
