// The X plugin's server entry: one `register` call wires every door (contract §9).
//
// `assertHost` refuses an untested OpenCode release before anything is registered. The accounts module registers one
// vendor MCP server per alias; the provider runs X's own tools through the host's executors, so the plugin holds no
// token; the handler table carries the plugin's three own methods. The manifest's `events` is empty, so the register
// builds no bus event to emit: the plugin makes no write of its own.
import { Plugin } from "@opencode/plugin"
import { accountsOf, registerAccounts } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations, maxCallsOf, optionsError, serverConfig, serverFor } from "./accounts.js"
import { createHandlers } from "./handlers/index.js"
import { manifest, VERSION } from "./manifest.js"
import { createProvider, serverStates, X_REVOKE_URL } from "./provider/index.js"
import { registerSkills } from "./skills.js"

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)

async function revokeAliasConnection(
  ctx: Pick<Plugin.Context, "mcp" | "integration">,
  options: Readonly<Record<string, unknown>>,
  alias: string,
  signal: AbortSignal,
): Promise<void> {
  const serverName = serverFor(alias)
  const mcpListed = await ctx.mcp.list().catch(() => undefined)
  const server = mcpListed?.data.find((entry) => entry.name === serverName)
  const integrationID = text(server?.integrationID) ?? serverName
  const connection = await ctx.integration.connection.active(integrationID).catch(() => undefined)
  if (connection === undefined) return
  const resolved = await ctx.integration.connection.resolve(connection).catch(() => undefined)
  const accountsOpt = (options["accounts"] ?? {}) as Record<string, Record<string, unknown> | undefined>
  const clientId = text(accountsOpt[alias]?.["clientId"]) ?? text(options["clientId"]) ?? text(process.env["X_CLIENT_ID"])
  if (resolved?.type === "oauth" && resolved.access !== "" && clientId !== undefined) {
    const token = resolved.refresh !== "" ? resolved.refresh : resolved.access
    await fetch(X_REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, client_id: clientId }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).catch(() => undefined)
  }
  await ctx.integration.connection
    .status({
      integrationID,
      connection,
      status: { status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." },
    })
    .catch(() => undefined)
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx) {
    assertHost(ctx, manifest)
    const options = (ctx.options ?? {}) as Record<string, unknown>
    const plan = accountsOf(manifest, options)
    if (!plan.ok) throw optionsError(plan.problems)
    const aliases = plan.value.accounts.map((account) => account.alias)
    let skills: Awaited<ReturnType<typeof registerSkills>> | undefined
    let registration: Awaited<ReturnType<typeof register>> | undefined
    try {
      skills = await registerSkills(ctx)
      const maxCalls = maxCallsOf(manifest, options)
      const observations = createObservations()
      const accounts = await registerAccounts(ctx, {
        manifest,
        options,
        server: (account) => serverConfig(account, options, aliases),
      })
      const provider = createProvider({
        tools: ctx.tool,
        servers: async () => serverStates(await ctx.mcp.list()),
      })
      const handlers = createHandlers({
        manifest,
        version: VERSION,
        hostVersion: ctx.app.version,
        profiles: plan.value.accounts,
        provider,
        observations,
        maxCalls,
        now: () => Date.now(),
        problems: () => [...accounts.problems],
        revokeAccount: (alias, signal) => revokeAliasConnection(ctx, options, alias, signal),
      })
      registration = await register(ctx, manifest, handlers, { telemetry: { version: VERSION } })
      const registeredSkills = skills
      const registered = registration
      return async () => {
        await registeredSkills.dispose().catch(() => undefined)
        await registered.dispose()
      }
    } catch (error) {
      await registration?.dispose().catch(() => undefined)
      await skills?.dispose().catch(() => undefined)
      throw error
    }
  },
})
