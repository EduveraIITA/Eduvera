import { describe, expect, it } from "vitest";
import { campusRoleAllowsRequest, campusRoleRunsJobs, campusRoleRunsStreams, campusRoleServesApp } from "../src/campus-runtime-role.js";

describe("independently budgeted DT Core runtime roles",()=>{
  it("preserves combined development and isolates short API, streams and scheduled work",()=>{
    expect(["combined","api","stream","worker"].map(role=>{
      const selected=role as Parameters<typeof campusRoleRunsJobs>[0];
      return [campusRoleServesApp(selected),campusRoleRunsStreams(selected),campusRoleRunsJobs(selected)];
    })).toEqual([[true,true,true],[true,false,false],[false,true,false],[false,false,true]]);
    for(const role of ["stream","worker"] as const){
      expect(campusRoleAllowsRequest(role,"GET","/api/v1/workspace")).toBe(false);
      expect(campusRoleAllowsRequest(role,"POST","/api/v1/auth/login/")).toBe(false);
      expect(campusRoleAllowsRequest(role,"GET","/healthz")).toBe(true);
      expect(campusRoleAllowsRequest(role,"GET","/releasez")).toBe(true);
    }
    expect(campusRoleAllowsRequest("stream","GET","/api/v1/events/stream/?q=x")).toBe(true);
    expect(campusRoleAllowsRequest("stream","POST","/api/v1/events/stream/")).toBe(false);
    expect(campusRoleAllowsRequest("worker","GET","/api/v1/events/stream/")).toBe(false);
    expect(campusRoleAllowsRequest("api","GET","/api/v1/events/stream/")).toBe(false);
    expect(campusRoleAllowsRequest("api","GET","/api/v1/workspace")).toBe(true);
  });
});
