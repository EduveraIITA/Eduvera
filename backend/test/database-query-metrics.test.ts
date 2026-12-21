import { expect,it } from 'vitest';
import fastify from 'fastify';
import { DatabaseQueryMetrics } from '../src/database/query-metrics.js';
it('keeps finite content-free SQL telemetry with cumulative buckets and failures',()=>{
  const metrics=new DatabaseQueryMetrics();metrics.record(3);metrics.record(300,true);metrics.record(90000);metrics.record(NaN);
  const output=metrics.prometheus();
  expect(output).toContain('seconds_bucket{le="0.005"} 1');
  expect(output).toContain('seconds_bucket{le="0.5"} 2');
  expect(output).toContain('seconds_bucket{le="+Inf"} 3');
  expect(output).toContain('failures_total 1');
  expect(output).not.toMatch(/tenant|student|SELECT|parameter/);
});

it('attributes interleaved query executions to registered route templates and unscoped work', async () => {
  const metrics = new DatabaseQueryMetrics();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = metrics.runForRequest('GET', '/api/v1/workspace', async () => {
    metrics.record(4);
    await gate;
    metrics.record(9);
  });
  metrics.runForRequest('GET', '/api/v1/schools/:schoolId/analytics/principal/', () => {
    metrics.record(12, true);
  });
  metrics.record(5);
  release();
  await first;
  const output = metrics.prometheus();
  expect(output).toContain('queries_total{route="/api/v1/workspace",method="GET"} 2');
  expect(output).toContain('requests_total{route="/api/v1/workspace",method="GET"} 1');
  expect(output).toContain('query_failures_total{route="/api/v1/schools/:schoolId/analytics/principal/",method="GET"} 1');
  expect(output).toContain('queries_total{route="unscoped",method="NONE"} 1');
});

it('retains the registered template through the real Fastify request lifecycle', async () => {
  const metrics = new DatabaseQueryMetrics();
  const app = fastify();
  try {
    app.addHook('onRequest', (request, _reply, done) => {
      metrics.runForRequest(request.method, request.routeOptions.url, done);
    });
    app.get('/api/v1/schools/:schoolId/probe', async () => {
      await Promise.resolve();
      metrics.record(7);
      return { ok: true };
    });
    const response = await app.inject('/api/v1/schools/private-actor-id/probe?secret=no');
    expect(response.statusCode).toBe(200);
    const output = metrics.prometheus();
    expect(output).toContain('queries_total{route="/api/v1/schools/:schoolId/probe",method="GET"} 1');
    expect(output).not.toContain('private-actor-id');
    expect(output).not.toContain('secret=no');
  } finally {
    await app.close();
  }
});
