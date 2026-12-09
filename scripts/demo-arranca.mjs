// npm run demo → servidor local en modo demostración (solo desarrollo). Ver scripts/demo.mjs.
process.env.DEMO = "1";
await import("./servidor-local.mjs");
