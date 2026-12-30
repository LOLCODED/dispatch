import { basename, win32 } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { shareableText } from './walkthrough-notes.mjs';

export const verificationBrief = ` Verification is part of this task. Exercise the change and a nearby regression using approved local checks and synthetic fixtures. Capture visible results in the dispatch browser when available. Use a focused test in an existing suite. After asserting the actual result, print DISPATCH_PROOF: {"scope":"change","scenario":"...","input":"...","expected":"...","observed":"..."} when supported. Use scope "regression" for the nearby case and concrete inputs and outputs for backend changes. List cases only the operator can try under DISPATCH_YOURS. Preserve the check recipe and isolation.`;

const proofPrefix = 'DISPATCH_PROOF: ';
const proofValues = ['input', 'expected', 'observed'];
const caseLimit = 24;

function scenarioOf(line) {
  const record = line.trimStart().replace(/^# /, '');
  if (!record.startsWith(proofPrefix) || record.length > 2400) return null;
  let result;
  try { result = JSON.parse(record.slice(proofPrefix.length)); } catch { return null; }
  if (!result || !['change', 'regression'].includes(result.scope) || typeof result.scenario !== 'string' ||
    !result.scenario.trim() || result.scenario.length > 500 || !proofValues.every(key => Object.hasOwn(result, key))) return null;
  const values = proofValues.map(key => [key, typeof result[key] === 'string' ? result[key] : JSON.stringify(result[key])]);
  if (values.some(([, value]) => value.length > 500)) return null;
  const fields = Object.fromEntries(values.map(([key, value]) => [key, shareableText(value)]));
  return { scope: result.scope, scenario: shareableText(result.scenario), ...fields, matched: isDeepStrictEqual(result.expected, result.observed) };
}

function nodeScenarios(command, output) {
  const [executable = '', ...args] = command ?? [];
  if (!/^node(?:\.exe)?$/i.test(basename(win32.basename(executable))) || !args.includes('--test')) return [];
  if (!/^ℹ pass [1-9]\d*\s*$/m.test(output) || !/^ℹ fail 0\s*$/m.test(output)) return [];
  return output.split('\n').flatMap(line => {
    const match = /^✔ (.+) \(\d+(?:\.\d+)?ms\)\s*$/.exec(line);
    return match ? [shareableText(match[1]).slice(0, 200)] : [];
  });
}

// Callers supply checks already selected for the saved revision and final attempt. A check that
// failed, skipped, or was accepted as a base failure cannot supply passing behavior evidence.
export function verificationEvidence(checks) {
  let remaining = caseLimit;
  const evidence = [];
  for (const check of checks) {
    if (!remaining) break;
    if (check.status !== 'passed' || check.accepted || !check.name || !check.output) continue;
    const output = check.output.replace(/\x1b\[[0-9;]*m/g, '');
    const examples = output.split('\n').map(scenarioOf).filter(Boolean).slice(0, remaining);
    const scenarios = examples.length ? [] : nodeScenarios(check.command, output).slice(0, remaining);
    if (!examples.length && !scenarios.length) continue;
    evidence.push({ check: check.name, revision: check.revision, examples, scenarios });
    remaining -= examples.length + scenarios.length;
  }
  return evidence;
}
