#!/usr/bin/env node
/**
 * Exercises check-skill.mjs the way an author runs it: against the shipped examples and against
 * disposable skill folders. No dependencies; Node 18 or later.
 *
 *   node check-skill.test.mjs
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const checker = join(here, "check-skill.mjs");

function run(...args) {
  return spawnSync(process.execPath, [checker, ...args], {
    encoding: "utf8",
    cwd: here,
  });
}

function withSkill(frontmatter, body, fn, { id = "sample-skill" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "imd-skill-"));
  const dir = join(root, id);
  mkdirSync(dir);
  writeFileSync(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\n\n${body}\n`);
  try {
    return fn(dir);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const runnable = `id: sample-skill
version: 1
description: A minimal valid implement skill used only in these tests.
role: implement
kind: code
judge: verifier-rerun
requires:
variables:
  - objective
objective: "{{objective}}"
acceptanceCriteria:
  - the delivered files meet the objective`;

test("usage is printed when no directory is given", () => {
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node check-skill\.mjs/);
});

test("--help prints usage and exits 0", () => {
  const result = run("--help");
  assert.equal(result.status, 0);
  assert.match(result.stderr, /usage: node check-skill\.mjs/);
});

test("every shipped example and the authoring guide itself pass", () => {
  const result = run(
    "examples/adversarial-review",
    "examples/create-image",
    "examples/fix-findings",
    "examples/implement-one-contract",
    "examples/oracle-assess",
    "examples/solidity-security-review",
    "skill-authoring",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ok {2}adversarial-review/);
  assert.match(result.stdout, /ok {2}solidity-security-review v2: reference/);
  assert.match(result.stdout, /ok {2}skill-authoring v1: reference/);
  assert.equal(result.stderr, "");
});

test("a minimal implement skill passes", () => {
  withSkill(runnable, "Do the work named in the objective.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /ok {2}sample-skill v1: implement, judge verifier-rerun \(class 1\), checks foundry/);
  });
});

test("kind must be one of the guide's closed set", () => {
  withSkill(runnable.replace("kind: code", "kind: website"), "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /kind must be one of code, fuzz, research — got website/);
  });
});

test("kind fuzz and research are accepted", () => {
  for (const kind of ["fuzz", "research"]) {
    withSkill(runnable.replace("kind: code", `kind: ${kind}`), "Do the work.", (dir) => {
      const result = run(dir);
      assert.equal(result.status, 0, result.stderr);
    });
  }
});

test("checks: none cannot claim a re-run verdict", () => {
  const fields = runnable.replace("judge: verifier-rerun", "judge: verifier-rerun\nchecks: none");
  withSkill(fields, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checks: none runs nothing, so judge must be verifier-paths/);
  });
});

test("verifier-paths cannot sit next to a suite", () => {
  const fields = runnable.replace("judge: verifier-rerun", "judge: verifier-paths");
  withSkill(fields, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /judge: verifier-paths claims nothing ran, but checks is foundry/);
  });
});

test("writes may not reach .github", () => {
  const fields = `${runnable}
writes:
  - .github/workflows/ci.yml`;
  withSkill(fields, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /writes may not reach \.github\/workflows\/ci\.yml/);
  });
});

test("an undeclared placeholder is refused", () => {
  withSkill(runnable, "Write {{contract}} and nothing else.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /uses \{\{contract\}\} without declaring it/);
  });
});

test("an unused variable is refused", () => {
  const fields = runnable.replace(
    "variables:\n  - objective",
    "variables:\n  - objective\n  - contract",
  );
  withSkill(fields, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /declares contract and never uses it/);
  });
});

test("copied skills need all three provenance fields, and a full sha", () => {
  const partial = `${runnable}\nupstream: https://example.com/skill`;
  withSkill(partial, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /a copied skill needs upstreamCommit, licence as well/);
  });
  const shortSha = `${runnable}
upstream: https://example.com/skill
upstreamCommit: abcdef0
licence: MIT`;
  withSkill(shortSha, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /upstreamCommit must be a full 40-character sha/);
  });
});

test("a reference may not declare work fields, and premium is not an author-set tier", () => {
  const reference = `id: sample-skill
version: 1
description: Knowledge only.
role: reference
kind: code
requires:
variables:`;
  withSkill(reference, "Background for another node.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
  });
  withSkill(`${reference}\nobjective: do not`, "Background.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /a reference is knowledge, not work — it may not declare objective/);
  });
  const premium = runnable.replace("judge: verifier-rerun", "judge: verifier-rerun\ninference: premium");
  withSkill(premium, "Do the work.", (dir) => {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /inference must be one of economy, standard — got premium/);
  });
});

test("several refusals are all reported", () => {
  const root = mkdtempSync(join(tmpdir(), "imd-skills-"));
  try {
    const first = join(root, "sample-skill");
    mkdirSync(first);
    writeFileSync(join(first, "SKILL.md"), `---\n${runnable.replace("kind: code", "kind: website")}\n---\n\nDo the work.\n`);
    const second = join(root, "other-skill");
    cpSync(first, second, { recursive: true });
    writeFileSync(
      join(second, "SKILL.md"),
      `---\nid: other-skill\nversion: 1\ndescription: x\nrole: implement\nkind: no-such\njudge: verifier-rerun\nrequires:\nvariables:\n  - objective\nobjective: "{{objective}}"\nacceptanceCriteria:\n  - done\n---\n\nDo the work.\n`,
    );
    const result = run(first, second);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /sample-skill\/SKILL\.md: kind must be one of/);
    assert.match(result.stderr, /other-skill\/SKILL\.md: kind must be one of/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
