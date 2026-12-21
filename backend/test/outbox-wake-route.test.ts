import { describe,expect,it,vi } from "vitest";
import fastify from "fastify";
import type { OAuth2Client } from "google-auth-library";
import { registerOutboxWakeRoute } from "../src/school/outbox-wake-route.js";

describe("authenticated request-woken outbox",()=>{
  it("drains only for the signed configured invoker and retains retry on an incomplete batch",async()=>{
    const identity={audience:"https://fictional-worker.run.app",invokerEmail:"outbox@fixture.iam.gserviceaccount.com"};
    const app=fastify(),drainLiveOutbox=vi.fn().mockResolvedValue({scans:1,moreReady:false});
    const verifyIdToken=vi.fn(({idToken,audience})=>{
      expect(audience).toBe(identity.audience);
      if(idToken==="invalid")return Promise.reject(Error("Invalid signature"));
      return Promise.resolve({getPayload:()=>({email:idToken==="other"?"other@fixture.iam.gserviceaccount.com":identity.invokerEmail,email_verified:idToken!=="unverified"})});
    });
    registerOutboxWakeRoute(app,{drainLiveOutbox},identity,{verifyIdToken} as unknown as Pick<OAuth2Client,"verifyIdToken">);
    const call=(token?:string)=>app.inject({method:"POST",url:"/internal/outbox/drain",headers:token?{authorization:`Bearer ${token}`}:{},payload:{message:{data:"neutral wake"}}});
    try {
      expect((await call()).statusCode).toBe(401);
      expect((await call("invalid")).statusCode).toBe(401);
      expect((await call("other")).statusCode).toBe(403);
      expect((await call("unverified")).statusCode).toBe(403);
      expect(drainLiveOutbox).not.toHaveBeenCalled();
      expect((await call("valid")).statusCode).toBe(204);
      drainLiveOutbox.mockResolvedValueOnce({scans:8,moreReady:true});
      expect((await call("valid")).statusCode).toBe(503);
      drainLiveOutbox.mockRejectedValueOnce(Error("database unavailable"));
      expect((await call("valid")).statusCode).toBe(503);
      expect(drainLiveOutbox).toHaveBeenCalledTimes(3);
    } finally {await app.close();}
  });
});
