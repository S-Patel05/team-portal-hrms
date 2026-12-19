// Node module hooks for tsx-run processes (worker, scripts): `server-only` and
// `client-only` are React-bundler markers that throw outside Next's bundler conditions.
import { registerHooks } from "node:module";

const EMPTY = "data:text/javascript,export%20%7B%7D";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only" || specifier === "client-only") {
      return { url: EMPTY, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
