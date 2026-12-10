# `asha-backend/` — Undeployed Legacy Archive

> **Important:** The root `clinic-queue-backend` Maven project (`../pom.xml`) is the **sole runtime and AWS Lambda backend** for AarogyaFlow / ClinicQueue (including all `/api/asha/**`, `/api/anm/**`, `/api/sync/**`, `/api/surveys/**`, `/api/followups/**`, and `/api/auth/worker/**` endpoints).

`asha-backend/` is an **undeployed legacy archive** from an earlier standalone split. It is **not** built, packaged, or deployed by the production pipeline or Lambda deployment scripts, and it is kept in the repository solely with security-hardened configuration for reference.

All active backend development, security fixes, and deployments must be made in the root `clinic-queue-backend` codebase (`../src/`).
