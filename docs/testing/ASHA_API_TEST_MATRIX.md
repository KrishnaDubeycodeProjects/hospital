# ASHA Worker & CHO Monitoring — Complete API Inventory & Verification Matrix

**Branch:** `feat/asha-integration-v3`  
**Frontend Root:** `asha-app/`  
**Active Backend:** `src/main/java/com/qdischarge/clinicqueue/asha/` + `com/qdischarge/clinicqueue/controller/OtpController.java`  
**Security Filter:** `src/main/java/com/qdischarge/clinicqueue/security/SecurityConfig.java` (`JwtAuthFilter`)  
**Note:** Legacy `asha-backend/` is excluded from active API delivery.

---

## 1. Complete Endpoint Matrix

| Feature | HTTP Method | Endpoint | Frontend Caller | Backend Controller | Auth Required | Test Status |
|---|---|---|---|---|---|---|
| Health Ping | `GET` | `/actuator/health` | `SyncApi.pingServer` (`syncApi.ts:325`) | Spring Boot Actuator | Public (`permitAll`) | **PASS** (HTTP `200 UP` on cloud & unit config) |
| Send OTP | `POST` | `/api/auth/otp/send` | `AuthContext.sendOtp` (`AuthContext.tsx:292`) | `OtpController.send` | Public (rate-limited) | **PASS** (`OtpServiceTestOtpTest`, `AshaSecurityFilterChainWebMvcTest`) |
| Verify OTP & Issue Worker JWT | `POST` | `/api/auth/otp/verify` | `AuthContext.verifyOtp` (`AuthContext.tsx:350`) | `OtpController.verify` | Public (rate-limited) | **PASS** (`AshaSecurityFilterChainWebMvcTest`, rejects unregistered `403`, bad OTP `400`) |
| Register ASHA / ANM Worker | `POST` | `/api/asha/register` | `AuthContext.addWorkerByCho` (`AuthContext.tsx:543`) | `AshaWorkerController.register` | `ROLE_CHO` or `ROLE_ADMIN` | **PASS** (`AshaChoSyncE2ETest`, `AshaSecurityFilterChainWebMvcTest`) |
| Fetch Worker Profile (`/me`) | `GET` | `/api/asha/me` | `AuthContext.verifyOtp` (`AuthContext.tsx:385`) | `AshaWorkerController.getByPhone` | Worker JWT (`ASHA/ANM/CHO/ADMIN/DOCTOR`) | **PASS** (`AshaChoSyncE2ETest`, `AshaSecurityFilterChainWebMvcTest`; fixed `0` householdCount bug) |
| ASHA Dashboard Summary | `GET` | `/api/asha/dashboard` | Server-ready (`Clinic/WebView` contract; app derives local dashboard from cached sync) | `AshaWorkerController.getDashboard` | Worker JWT | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| List ASHA Families | `GET` | `/api/asha/families` | Replaced by `SyncApi` download in mobile; supported server-side | `AshaWorkerController.listFamilies` | Worker JWT | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Get Family Detail | `GET` | `/api/asha/families/{id}` | Backend REST completeness | `AshaWorkerController.getFamilyDetail` | Worker JWT + Family Owner (`403` IDOR) | **PASS** (`AshaOwnershipSecurityTest`, `AshaSecurityFilterChainWebMvcTest`) |
| Get Family Members | `GET` | `/api/asha/families/{id}/members` | Backend REST completeness | `AshaWorkerController.getFamilyMembers` | Worker JWT + Family Owner (`403` IDOR) | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Create Family | `POST` | `/api/asha/families` | Replaced offline by `POST /api/sync/upload`; supported server-side | `AshaWorkerController.createFamily` | Worker JWT | **PASS** (Compiled + owner-scoped `createFamily`) |
| Add Family Member | `POST` | `/api/asha/families/{id}/members` | Replaced offline by `POST /api/sync/upload`; supported server-side | `AshaWorkerController.addMember` | Worker JWT + Family Owner | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Update Family Member | `PUT` | `/api/asha/families/{familyId}/members/{memberId}` | Backend REST completeness | `AshaWorkerController.updateMember` | Worker JWT + Owner | **PASS** (Owner guard in `AshaWorkerController`) |
| Delete Family Member | `DELETE` | `/api/asha/families/{familyId}/members/{memberId}` | Replaced offline by `POST /api/sync/upload` `deletedMembers`; supported server-side | `AshaWorkerController.deleteMember` | Worker JWT + Owner | **PASS** (Owner guard in `AshaWorkerController`) |
| Set Family Visit Interval | `PUT` | `/api/asha/families/{id}/visit-interval` | Replaced offline by `POST /api/sync/upload` `UPDATE_FAMILY`; supported server-side | `AshaWorkerController.setVisitInterval` | Worker JWT + Family Owner | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Household Priority Matrix Grid | `GET` | `/api/asha/grid` | App builds grid offline from synced families | `AshaWorkerController.getGridData` | Worker JWT | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Batch Sync Upload (v2) | `POST` | `/api/sync/upload` | `SyncApi.syncOutbox` (`syncApi.ts:432`) | `SyncController.upload` | `ASHA/ANM/CHO/ADMIN` | **PASS** (`AshaChoSyncE2ETest`, `Subtask5PostgresE2ETest`, `SyncServiceContractTest`; fixed `visit_logs` `ON CONFLICT` partial index) |
| Batch Sync Download (v2) | `GET` | `/api/sync/download` | `SyncApi.syncOutbox` (`syncApi.ts:538`) | `SyncController.download` | `ASHA/ANM/CHO/ADMIN` | **PASS** (`AshaChoSyncE2ETest`, `Subtask5PostgresE2ETest`, `AshaSecurityFilterChainWebMvcTest`) |
| Hand-off Surveys to ANM | `POST` | `/api/sync/send-to-anm` | `SyncApi.sendDataToAnm` (`syncApi.ts:462, 731`) | `SyncController.sendToAnm` | `ASHA/ANM/CHO/ADMIN` | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Register ANM Profile | `POST` | `/api/anm/register` | Server provisioning endpoint | `AnmController.register` | `CHO` or `ADMIN` | **PASS** (`SecurityConfig` enforced) |
| Get ANM Profile + QR | `GET` | `/api/anm/me` | Backend REST completeness | `AnmController.getMe` | `ANM/CHO/ADMIN` | **PASS** (`AshaOwnershipSecurityTest`, `AshaSecurityFilterChainWebMvcTest`) |
| List ANM Incoming Queue | `GET` | `/api/anm/data?section=ALL` | `SyncApi.getAnmIncomingData` (`syncApi.ts:201`) | `AnmController.getIncomingData` | `ANM/CHO/ADMIN` | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| List ANM's ASHAs | `GET` | `/api/anm/ashas` | `SyncApi.getAnmAshas` (`syncApi.ts:213`) | `AnmController.listAshaWorkers` | `ANM/CHO/ADMIN` (`403` for `ASHA`) | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| List ASHA Forms Sent to ANM | `GET` | `/api/anm/data/{ashaPhone}/forms` | `SyncApi.getAnmAshaForms` (`syncApi.ts:221`) | `AnmController.getMemberForms` | `ANM` (assigned) / `CHO` (sector) / `ADMIN` | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Create/Update ANM VHND Session | `POST` | `/api/anm/session` (alias `/api/anm/qr`) | `SyncApi.registerAnmSession` (`syncApi.ts:183`) | `AnmController.createSession` | `ANM/CHO/ADMIN` | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| List/Categories/Templates Surveys | `GET` | `/api/surveys/categories`, `/api/surveys/templates` | Mobile uses offline catalog (`seedData`); server-backed for web/future | `SurveyController` | Worker JWT | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Submit / List / Get Surveys | `POST/GET` | `/api/surveys/responses`, `/api/surveys/responses/{id}` | Mobile uses `POST /api/sync/upload`; direct endpoints also owner-secured | `SurveyController` | Worker JWT + Owner/Sector | **PASS** (`AshaOwnershipSecurityTest`, `AshaSecurityFilterChainWebMvcTest`) |
| List / Today / Overdue Follow-ups | `GET` | `/api/followups`, `/today`, `/overdue` | Mobile uses `GET /api/sync/download`; direct REST owner-scoped | `FollowUpController` | Worker JWT | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |
| Complete / Cancel Follow-up | `PUT` | `/api/followups/{id}/complete`, `/cancel` | Mobile uses `POST /api/sync/upload`; direct REST owner-scoped | `FollowUpController` | Worker JWT + Owner (`403` IDOR) | **PASS** (`AshaOwnershipSecurityTest`, `AshaSecurityFilterChainWebMvcTest`) |
| Simulate Missed Referral | `POST` | `/api/followups/simulate-missed-referral` | `SyncApi.simulateMissedReferral` (`syncApi.ts:659`) | `FollowUpController.simulateMissedReferral` | `ASHA/ANM/CHO/ADMIN` | **PASS** (Owner-scoped to authenticated worker) |
| CHO Sector Referrals | `GET` | `/api/asha/cho/referrals?scope=all\|pending` | `SyncApi.getChoSectorReferrals` (`syncApi.ts:597`) | `ChoSectorReferralController.sectorReferrals` | `CHO` or `ADMIN` (`403` non-CHO) | **PASS** (`ChoSectorReferralControllerTest`, `AshaChoSyncE2ETest`) |
| Approve Referral (CHO) | `POST` | `/api/asha/referrals/{id}/approve` | `SyncApi.syncOutbox` (`syncApi.ts:485`) | `ChoSectorReferralController.approve` | `CHO` (own sector) / `ADMIN` | **PASS** (`ChoSectorReferralControllerTest`, `AshaChoSyncE2ETest`) |
| CHO Sector Workers & Daily Metrics | `GET` | `/api/asha/cho/workers` | `SyncApi.getChoSectorWorkers` (`syncApi.ts:235`) | `ChoSectorReferralController.sectorWorkers` | `CHO` or `ADMIN` | **PASS** (`Subtask5PostgresE2ETest`, `ChoSectorReferralControllerTest`) |
| CHO Worker 14-Day Activity | `GET` | `/api/asha/cho/workers/{phone}/activity` | `SyncApi.getChoWorkerActivity` (`syncApi.ts:305`) | `ChoSectorReferralController.workerActivity` | `CHO` (own sector -> `404` outside) | **PASS** (`Subtask5PostgresE2ETest`, `ChoSectorReferralControllerTest`) |
| CHO Worker Daily Flat Visits | `GET` | `/api/asha/cho/workers/{phone}/daily-visits` | `SyncApi.getChoWorkerDailyVisits` (`syncApi.ts:277`) | `ChoSectorReferralController.workerDailyVisits` | `CHO` (own sector -> `404` outside) | **PASS** (`Subtask5PostgresE2ETest`, `ChoSectorReferralControllerTest`) |
| CHO Mark Worker Attendance / OD | `POST` | `/api/asha/cho/workers/{phone}/attendance` | `SyncApi.markChoWorkerAttendance` (`syncApi.ts:292`) | `ChoSectorReferralController.markAttendance` | `CHO` (own sector) / `ADMIN` | **PASS** (`Subtask5PostgresE2ETest`, `ChoSectorReferralControllerTest`, `AshaSecurityFilterChainWebMvcTest`) |
| CHO List Sector Buildings | `GET` | `/api/asha/cho/buildings` | `BroadcastApi.getBuildings` (`broadcastApi.ts:151`) | `BroadcastController.buildings` | `CHO` or `ADMIN` | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`) |
| CHO Create Broadcast / Initiative | `POST` | `/api/asha/cho/broadcasts` | `BroadcastApi.send` (`broadcastApi.ts:180`) | `BroadcastController.create` | `CHO` or `ADMIN` (`WORKER_OUTSIDE_SECTOR` -> `403`) | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`) |
| CHO List Sent Broadcasts | `GET` | `/api/asha/cho/broadcasts` | `BroadcastApi.sent` (`broadcastApi.ts:212`) | `BroadcastController.sent` | `CHO` or `ADMIN` | **PASS** (`BroadcastControllerTest`) |
| CHO Withdraw Broadcast | `POST` | `/api/asha/cho/broadcasts/{id}/withdraw` | `BroadcastApi.withdraw` (`broadcastApi.ts:222`) | `BroadcastController.withdraw` | Sender (`CHO`/`ADMIN`) | **PASS** (`BroadcastControllerTest`) |
| CHO Upload Initiative Audio (BYTEA) | `POST` | `/api/asha/cho/broadcasts/{id}/audio` | `BroadcastApi.uploadAudio` (`broadcastApi.ts:198`) | `BroadcastController.uploadAudio` | Sender (`CHO`/`ADMIN`), `<=2MB`, MIME check | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`) |
| Worker Download Initiative Audio | `GET` | `/api/asha/broadcasts/{id}/audio` | `playBroadcastVoiceNote` (`audioRecorder.ts:215`) | `BroadcastController.downloadAudio` | Sender or Addressed Worker (`404` otherwise) | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`) |
| Worker Broadcast / Initiative Inbox | `GET` | `/api/asha/broadcasts/inbox` | `BroadcastApi.refreshInbox` (`broadcastApi.ts:122`) | `BroadcastController.inbox` | `ASHA` or `ANM` only | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`; fixed `jsonb_exists`) |
| Worker Acknowledge Read / Done | `POST` | `/api/asha/broadcasts/{id}/ack` | `BroadcastApi.acknowledge` (`broadcastApi.ts:92`) | `BroadcastController.ack` | Addressed `ASHA`/`ANM` (`404` outside) | **PASS** (`Subtask5PostgresE2ETest`, `BroadcastControllerTest`) |
| Admin Oversight (legacy cross-sector) | `GET` | `/api/cho/analytics`, `/api/cho/referrals` | Not called by mobile app (Admin web only) | `ChoAnalyticsController` | `ROLE_ADMIN` ONLY (`403` for `CHO`/`ASHA`) | **PASS** (`AshaSecurityFilterChainWebMvcTest`) |

---

## 2. Mismatches & Bugs Discovered + Fixed in Stage 3 Verification

1. **PostgreSQL `visit_logs` `ON CONFLICT` Runtime Failure (Critical Fix)**
   - `SyncService.upsertVisitLog` used `ON CONFLICT (offline_id) DO NOTHING`, which PostgreSQL rejected (`ERROR: there is no unique or exclusion constraint matching the ON CONFLICT specification`) against partial index `idx_vl_offline ON visit_logs (offline_id) WHERE offline_id IS NOT NULL`.
   - Fixed in `SyncService.java` to `ON CONFLICT (offline_id) WHERE offline_id IS NOT NULL DO NOTHING RETURNING id` and verified via real PostgreSQL 13 (`Subtask5PostgresE2ETest`).
2. **PostgreSQL JDBC JSONB `?` Operator Collision Risk (Critical Fix)**
   - `BroadcastService.ASSIGNED_MATCH` used `b.assigned_ashas ? :w`. PostgreSQL/Spring JDBC drivers can treat literal `?` as a positional parameter placeholder.
   - Replaced with `jsonb_exists(b.assigned_ashas, :w)` and verified in real PostgreSQL 13 (`Subtask5PostgresE2ETest`).
3. **`GET /api/asha/me` `householdCount: null` for Newly Registered Workers (Fixed)**
   - `AshaWorkerService.getProfileForMe` guarded `if (households != null && households > 0)`, returning `null` instead of `0` (`AshaChoSyncE2ETest` failed with `expected <0> but was <null>`).
   - Fixed to `if (households != null)`, and aligned default `preferredLanguage` fallback from `"hi"` to `"en"`.
4. **Native Android Voice Recording Module Gap (Fixed)**
   - `asha-app/package.json` lacked `expo-av` and `expo-file-system`, causing Android audio recording to fall back to `NATIVE_AUDIO_UNLINKED`.
   - Installed `expo-av@~15.0.2` and `expo-file-system@~18.0.12`, added the `expo-av` config plugin to `asha-app/app.json`, and updated `audioRecorder.ts` to use `expo-file-system` cache `.m4a`/Base64 I/O on Android/iOS.
5. **Cloud Backend Deployment Parity Blocker (Documented — Phase 9)**
   - `CLOUD_API_URL` (`https://r30w1p3cyh.execute-api.us-east-1.amazonaws.com`) is reachable (`200 /actuator/health`), while `frontend/.env.production`'s URL (`https://wxqpbmjdodydol5eiz5pcr6s2m0dwjnu.lambda-url.us-east-1.on.aws`) fails to connect. Because AWS deployment is explicitly unauthorized in Stage 3, the updated Stage 2/3 backend (Subtask #5 endpoints + `visit_logs` `ON CONFLICT` fix + `jsonb_exists` fix + `householdCount=0` fix) is verified locally and on PostgreSQL 13, **not yet deployed to AWS Lambda**.
