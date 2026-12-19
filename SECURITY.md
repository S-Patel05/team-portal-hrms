# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report them privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (a private security advisory). Include:

- what is affected (route, module, configuration) and the version or commit;
- steps to reproduce, or a proof of concept;
- the impact you expect (for example, data a role should not see, or a way past sign-in).

You should get an acknowledgement within a few working days. We will keep you updated while we fix it and credit you in the advisory unless you would rather stay anonymous.

## Scope

In scope: the portal (`src/`), the worker, the Chrome extension (`extension/`), database migrations and triggers, the Docker images and the deployment examples in this repository.

Particularly interesting areas:

- authorisation (roles, scopes, per-person grants, "View as");
- pricing isolation (prices reaching anyone without `pricing.view`, exports, share links or AI prompts);
- the vault (secrets readable by the web process or returned to a browser);
- payroll and finance data visible below Super Admin;
- share links, demo sandboxing and the extension API (`/api/ext/v1`).

Out of scope: issues that need a compromised server or leaked environment file, denial of service by volume, and findings in third-party dependencies without a working exploit against this project (please report those upstream).

## Supported versions

Security fixes go into the default branch. Deployments should track it or the latest release.

## Running it safely

- Keep environment files outside the repository and out of Docker build contexts; never commit `.env.local` or a production env file.
- Give only the worker `VAULT_PRIVATE_KEYS`, and keep an offline copy of the vault keys separate from database backups.
- Use separate database roles for the app and for pricing (see `docs/deployment.md`).
- Serve the portal over HTTPS behind a proxy that overwrites `X-Forwarded-For`, and set `TRUSTED_PROXY_HOPS`.
