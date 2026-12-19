/** Global test setup: safe defaults; never point tests at a developer database. */
process.env.LOG_LEVEL = "silent";
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret";
process.env.GOOGLE_WORKSPACE_DOMAIN ??= "example.com";
process.env.STORAGE_DRIVER = "local";
process.env.AI_PROVIDER = "fake";
