/** Run kind names (shared by the web process, which creates runs, and the worker, which executes them). */
export const GEN_KINDS = {
  elicit: "gen_elicit",
  blueprint: "gen_blueprint",
  spec: "gen_spec",
  review: "gen_review",
  rewrite: "gen_rewrite",
} as const;
