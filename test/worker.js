// The real bot, plus a clock that tests can move and a way to make its alarm go off now.
import bot, { Server as RealServer } from "../src/index.js";

export class Server extends RealServer {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.time = (await ctx.storage.get("time")) ?? Date.now(); });
  }
  now() {
    return this.time;
  }
  async setTime(time) {
    this.time = time;
    await this.ctx.storage.put("time", time);
  }
  /** Runs the alarm handler and says when it wants to be woken next. */
  async ring() {
    await this.alarm();
    return this.nextAlarm();
  }
  async nextAlarm() {
    const at = await this.ctx.storage.getAlarm();
    await this.ctx.storage.deleteAlarm(); // tests decide when it rings
    return at;
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    const server = env.SERVERS.get(env.SERVERS.idFromName("guild"));
    if (pathname === "/test/time") return Response.json((await server.setTime(Number(searchParams.get("ms")))) ?? null);
    if (pathname === "/test/ring") return Response.json(await server.ring());
    if (pathname === "/test/alarm") return Response.json(await server.nextAlarm());
    return bot.fetch(request, env, ctx);
  },
};
