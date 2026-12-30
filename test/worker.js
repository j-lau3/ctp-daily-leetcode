// The real bot, plus a way for tests to make the daily alarm go off now.
import bot, { Server as RealServer } from "../src/index.js";

export class Server extends RealServer {
  async due() {
    await this.ctx.storage.put("state", { ...(await this.load()), lastPosted: "2000-01-01" });
    await this.ctx.storage.setAlarm(Date.now());
  }
  nextAlarm() {
    return this.ctx.storage.getAlarm();
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const server = env.SERVERS.get(env.SERVERS.idFromName("guild"));
    if (pathname === "/test/due") return Response.json((await server.due()) ?? null);
    if (pathname === "/test/alarm") return Response.json(await server.nextAlarm());
    return bot.fetch(request, env);
  },
};
