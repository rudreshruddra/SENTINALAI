/**
 * SentinelAI 4.0 Ultimate Edition — End-to-End API, Security & Integrity Test Suite
 * Tests all 10 SentinelAI 4.0 modules against a live FastAPI backend with zero faked results.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const BASE_URL = (process.env.BACKEND_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');

async function apiReq(method, endpoint, token, body, isFormData = false) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!isFormData && body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    data = await res.json();
  } else {
    data = await res.text();
  }
  return { status: res.status, data };
}

async function registerAndLogin(prefix) {
  const email = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@sentinelai-qa.org`;
  const password = 'StrongPassword!40';
  const reg = await apiReq('POST', '/api/v1/auth/register', null, {
    email,
    password,
    full_name: `Sentinel ${prefix}`,
  });
  assert.ok([200, 201].includes(reg.status), `Register failed (${reg.status}): ${JSON.stringify(reg.data)}`);
  const login = await apiReq('POST', '/api/v1/auth/login', null, { email, password });
  assert.strictEqual(login.status, 200, `Login failed (${login.status}): ${JSON.stringify(login.data)}`);
  return { email, token: login.data.access_token };
}

const results = [];
async function runTest(id, moduleName, name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ id, module: moduleName, name, status: 'PASSED', duration_ms: Date.now() - t0 });
    console.log(`  [PASS] ${id} (${moduleName}): ${name}`);
  } catch (err) {
    results.push({ id, module: moduleName, name, status: 'FAILED', duration_ms: Date.now() - t0, error: err.message });
    console.error(`  [FAIL] ${id} (${moduleName}): ${name} -> ${err.message}`);
  }
}

(async () => {
  console.log(`\n=== SentinelAI 4.0 Ultimate Edition Automated Test Suite (${BASE_URL}) ===\n`);

  let owner, otherUser, deviceId, caseId, vaultItemId, journeyId;

  await runTest('V4-001', 'Health', 'Health endpoint reports SentinelAI 4.0 edition', async () => {
    const r = await apiReq('GET', '/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.status, 'ok');
    assert.strictEqual(r.data.edition, 'SentinelAI 4.0 Ultimate');
  });

  await runTest('V4-002', 'Auth', 'Register and authenticate primary owner & secondary tenant', async () => {
    owner = await registerAndLogin('v4owner');
    otherUser = await registerAndLogin('v4other');
    assert.ok(owner.token && otherUser.token);
  });

  await runTest('V4-003', 'Overview', 'GET /v4/overview returns real live aggregated metrics', async () => {
    const r = await apiReq('GET', '/api/v1/v4/overview', owner.token);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.edition, 'SentinelAI 4.0 Ultimate');
    assert.ok(typeof r.data.threat_risk_score === 'number');
    assert.ok(r.data.evidence_vault && typeof r.data.evidence_vault.total === 'number');
  });

  await runTest('V4-004', 'Module 1: Threat AI', 'Run behavioral threat analysis returns explainable 0-100 score', async () => {
    const r = await apiReq('POST', '/api/v1/v4/threats/analyze', owner.token);
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.risk_score >= 0 && r.data.risk_score <= 100);
    assert.ok(Array.isArray(r.data.factors) && r.data.factors.length > 0);
    assert.ok(Array.isArray(r.data.recommendations) && r.data.recommendations.length > 0);
    assert.ok(r.data.metrics.disclaimer.includes('does not guarantee'));
  });

  await runTest('V4-005', 'Module 1: Threat AI', 'Threat history records trend entries', async () => {
    const r = await apiReq('GET', '/api/v1/v4/threats/history?limit=10', owner.token);
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.data) && r.data.length >= 1);
  });

  await runTest('V4-006', 'Module 2: Crime Scene', 'Create forensic case correlates timeline & separates facts vs AI', async () => {
    const r = await apiReq('POST', '/api/v1/v4/investigations', owner.token, {
      title: 'Suspicious Access Investigation',
      hours: 48,
    });
    assert.strictEqual(r.status, 200);
    caseId = r.data.id;
    assert.ok(r.data.case_code.startsWith('CASE-'));
    assert.ok(Array.isArray(r.data.observed_facts) && r.data.observed_facts.length > 0);
    assert.ok(Array.isArray(r.data.ai_interpretations) && r.data.ai_interpretations.length > 0);
    assert.ok(Array.isArray(r.data.evidence_gaps));
  });

  await runTest('V4-007', 'Module 2: Crime Scene', 'Forensic report endpoint enforces tenant isolation (IDOR check)', async () => {
    const own = await apiReq('GET', `/api/v1/v4/investigations/${caseId}/report`, owner.token);
    assert.strictEqual(own.status, 200);
    assert.strictEqual(own.data.owner_email, owner.email);
    const other = await apiReq('GET', `/api/v1/v4/investigations/${caseId}/report`, otherUser.token);
    assert.strictEqual(other.status, 404);
  });

  await runTest('V4-008', 'Module 3: Evidence Vault', 'Upload evidence seals SHA-256 hash & HMAC manifest signature', async () => {
    const fd = new FormData();
    const blob = new Blob(['SentinelAI 4.0 cryptographic test evidence payload'], { type: 'text/plain' });
    fd.append('file', blob, 'forensic-sample.txt');
    fd.append('notes', 'Automated SHA-256 test');
    const r = await apiReq('POST', '/api/v1/v4/vault/upload', owner.token, fd, true);
    assert.strictEqual(r.status, 200, `Upload failed: ${JSON.stringify(r.data)}`);
    vaultItemId = r.data.id;
    assert.strictEqual(r.data.sha256_hash.length, 64);
    assert.strictEqual(r.data.integrity_status, 'verified');
  });

  await runTest('V4-009', 'Module 3: Evidence Vault', 'Verify SHA-256 integrity and inspect chain-of-custody ledger', async () => {
    const v = await apiReq('POST', `/api/v1/v4/vault/${vaultItemId}/verify`, owner.token);
    assert.strictEqual(v.status, 200);
    assert.strictEqual(v.data.status, 'verified');
    assert.strictEqual(v.data.expected_sha256, v.data.actual_sha256);

    const c = await apiReq('GET', `/api/v1/v4/vault/${vaultItemId}/custody`, owner.token);
    assert.strictEqual(c.status, 200);
    assert.ok(c.data.access_logs.length >= 2);
    assert.ok(c.data.integrity_checks.length >= 1);

    const idor = await apiReq('GET', `/api/v1/v4/vault/${vaultItemId}/custody`, otherUser.token);
    assert.strictEqual(idor.status, 404);
  });

  await runTest('V4-010', 'Module 4: Guardian Network', 'Register device, list trust registry, update trust, and broadcast alert', async () => {
    const dev = await apiReq('POST', '/api/v1/devices', owner.token, {
      name: 'Pixel 9 Pro',
      platform: 'Android 15',
    });
    assert.ok([200, 201].includes(dev.status));
    deviceId = dev.data.id;

    const net = await apiReq('GET', '/api/v1/v4/network/devices', owner.token);
    assert.strictEqual(net.status, 200);
    assert.ok(net.data.devices.some((d) => d.device_id === deviceId));

    const rev = await apiReq('POST', `/api/v1/v4/network/devices/${deviceId}/trust`, owner.token, {
      trust_status: 'review',
      notes: 'Verifying device fingerprint',
    });
    assert.strictEqual(rev.status, 200);
    assert.strictEqual(rev.data.trust_status, 'review');

    const bcast = await apiReq('POST', '/api/v1/v4/network/broadcast', owner.token, {
      title: 'Guardian Sync Test',
      message: 'Cross-device alert verification',
      severity: 'medium',
    });
    assert.strictEqual(bcast.status, 200);
    assert.strictEqual(bcast.data.ok, true);
  });

  await runTest('V4-011', 'Module 5: Offline Intel', 'Batch offline sync deduplicates repeated client_event_id', async () => {
    const cid = `OFF-TEST-${Date.now()}`;
    const payload = {
      events: [{
        client_event_id: cid,
        event_type: 'offline_tamper',
        severity: 'high',
        title: 'Offline motion detected',
        detail: 'Queued while disconnected',
        captured_at: new Date().toISOString(),
        payload: { battery: 74 },
      }],
    };
    const first = await apiReq('POST', '/api/v1/v4/offline/sync', owner.token, payload);
    assert.strictEqual(first.status, 200);
    assert.strictEqual(first.data.accepted_count, 1);
    assert.strictEqual(first.data.duplicate_count, 0);

    const second = await apiReq('POST', '/api/v1/v4/offline/sync', owner.token, payload);
    assert.strictEqual(second.status, 200);
    assert.strictEqual(second.data.accepted_count, 0);
    assert.strictEqual(second.data.duplicate_count, 1);
  });

  await runTest('V4-012', 'Module 6: Emergency Defense', 'Trigger HIGH lockdown and clear via owner recovery code', async () => {
    const setPol = await apiReq('PUT', '/api/v1/v4/emergency/policy', owner.token, {
      auto_escalate: true,
      recovery_code: 'RECOVER-2026',
    });
    assert.strictEqual(setPol.status, 200);
    assert.strictEqual(setPol.data.has_recovery_code, true);

    const trig = await apiReq('POST', '/api/v1/v4/emergency/trigger', owner.token, {
      risk_level: 'HIGH',
      reason: 'Automated lockdown verification',
    });
    assert.strictEqual(trig.status, 200);
    assert.strictEqual(trig.data.lockdown_active, true);

    const badRec = await apiReq('POST', '/api/v1/v4/emergency/recover', owner.token, {
      recovery_code: 'WRONG-CODE',
    });
    assert.strictEqual(badRec.status, 403);

    const okRec = await apiReq('POST', '/api/v1/v4/emergency/recover', owner.token, {
      recovery_code: 'RECOVER-2026',
    });
    assert.strictEqual(okRec.status, 200);
    assert.strictEqual(okRec.data.lockdown_active, false);
  });

  await runTest('V4-013', 'Module 7: Privacy Leak Detector', 'Run privacy scan detects real configuration & permission risks', async () => {
    const scan = await apiReq('POST', '/api/v1/v4/privacy/scan', owner.token, {
      permissions: { geolocation: 'denied', camera: 'granted', notifications: 'denied' },
    });
    assert.strictEqual(scan.status, 200);
    assert.ok(scan.data.exposure_score > 0);
    assert.ok(scan.data.findings.some((f) => f.category === 'permissions'));
    assert.ok(scan.data.findings.some((f) => f.category === 'configuration'));
  });

  await runTest('V4-014', 'Module 8: Dynamic Trust Score', 'Evaluate guest trust scores cleanly', async () => {
    const r = await apiReq('GET', '/api/v1/v4/trust/evaluate', owner.token);
    assert.strictEqual(r.status, 200);
    assert.ok(typeof r.data.average_trust_score === 'number');
    assert.ok(Array.isArray(r.data.grants));
  });

  await runTest('V4-015', 'Module 9: Decoy Environment', 'Opt-in decoy workspace isolates real data & logs access alert', async () => {
    const cfg = await apiReq('PUT', '/api/v1/v4/decoy/config', owner.token, {
      enabled: true,
      decoy_pin: '9988',
      workspace_title: 'Shopping Notes',
      decoy_notes: ['Buy milk', 'Call plumber'],
      notify_owner_on_access: true,
    });
    assert.strictEqual(cfg.status, 200);
    assert.strictEqual(cfg.data.enabled, true);

    const wrong = await apiReq('POST', '/api/v1/v4/decoy/enter', owner.token, { pin: '0000' });
    assert.strictEqual(wrong.status, 403);

    const ok = await apiReq('POST', '/api/v1/v4/decoy/enter', owner.token, {
      pin: '9988',
      device_label: 'Android Test Device',
    });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.data.decoy_mode, true);
    assert.deepStrictEqual(ok.data.notes, ['Buy milk', 'Call plumber']);
  });

  await runTest('V4-016', 'Module 10: Safety Journey', 'Create journey, check-in, revoke GPS, and complete safely', async () => {
    const create = await apiReq('POST', '/api/v1/v4/journeys', owner.token, {
      title: 'Evening Commute',
      destination: 'Central Station',
      eta_minutes: 45,
      share_location: true,
      latitude: '12.971599',
      longitude: '77.594566',
    });
    assert.strictEqual(create.status, 200);
    journeyId = create.data.id;
    assert.strictEqual(create.data.share_location, true);

    const chk = await apiReq('POST', `/api/v1/v4/journeys/${journeyId}/checkin`, owner.token, {
      status: 'safe',
      note: 'Halfway there',
    });
    assert.strictEqual(chk.status, 200);
    assert.strictEqual(chk.data.checkins.length, 1);

    const revoke = await apiReq('POST', `/api/v1/v4/journeys/${journeyId}/toggle-location?share=false`, owner.token);
    assert.strictEqual(revoke.status, 200);
    assert.strictEqual(revoke.data.share_location, false);

    const comp = await apiReq('POST', `/api/v1/v4/journeys/${journeyId}/complete`, owner.token);
    assert.strictEqual(comp.status, 200);
    assert.strictEqual(comp.data.status, 'completed');
  });

  await runTest('V4-017', 'Security', 'Unauthenticated access to all v4 modules returns 401', async () => {
    for (const ep of [
      '/api/v1/v4/overview',
      '/api/v1/v4/threats/predict',
      '/api/v1/v4/investigations',
      '/api/v1/v4/vault',
      '/api/v1/v4/network/devices',
      '/api/v1/v4/offline/status',
      '/api/v1/v4/emergency/policy',
      '/api/v1/v4/privacy/findings',
      '/api/v1/v4/trust/evaluate',
      '/api/v1/v4/decoy/config',
      '/api/v1/v4/journeys',
    ]) {
      const r = await apiReq('GET', ep);
      assert.strictEqual(r.status, 401, `Expected 401 for ${ep}, got ${r.status}`);
    }
  });

  const passed = results.filter((r) => r.status === 'PASSED').length;
  const failed = results.filter((r) => r.status === 'FAILED').length;
  const outDir = path.join(__dirname, '..', 'Test_Results', 'Combined');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'sentinelai-v4-results.json'),
    JSON.stringify({ timestamp: new Date().toISOString(), total: results.length, passed, failed, results }, null, 2),
  );

  console.log(`\n=== SUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
