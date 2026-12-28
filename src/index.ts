// The X plugin's server entry: one `register` call wires every door (contract §9).
//
// `assertHost` starts on any OpenCode version (reporting untested releases through `status`) and refuses only when a
// required host function is missing, naming it. The accounts module registers one
// vendor MCP server per alias; the provider runs X's own tools through the host's executors, so the plugin holds no
// token for its own reads; and the handler table carries the plugin's own reads and its preview/commit actions. The
// manifest declares `events.changed`, which a commit emits for every source the action changes.
import { Plugin } from "@opencode/plugin"
import { accountsOf, registerAccounts } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations, dailyLimitsOf, effectiveAuthMode, maxCallsOf, optionsError, planRedirects, revokeAliasConnection, serverConfig } from "./accounts.js"
import { createHandlers } from "./handlers/index.js"
import { manifest, VERSION } from "./manifest.js"
import { createBrokerTokenCache, createBrokerToolCaller, usesHttpConnectorEndpoint, validateConnectorTokenEndpoint } from "./provider/broker.js"
import { createDailyBudget } from "./provider/daily-budget.js"
import { createProvider, serverStates, X_ENDPOINT, X_SCOPES } from "./provider/index.js"
import { createOwnerStore } from "./provider/owner-store.js"
import { MCP_ROUTES } from "./mcp-routes.js"
import { classifyMcpCall } from "./mcp-classify.js"
import { registerSkills } from "./skills.js"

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
      const dailyLimits = dailyLimitsOf(options, plan.value.accounts)
      const observations = createObservations({ ownerStore: createOwnerStore() })
      const dailyBudget = createDailyBudget({
        defaults: dailyLimits.defaults,
        byAlias: dailyLimits.byAlias,
        now: () => Date.now(),
      })
      const brokerAliases = new Set(
        plan.value.accounts
          .filter((account) => effectiveAuthMode(account, options, process.env) === "broker")
          .map((account) => account.alias),
      )
      const isBroker = (alias: string) => brokerAliases.has(alias)
      const brokerEndpointRaw =
        typeof options["connectorTokenEndpoint"] === "string" && options["connectorTokenEndpoint"].trim() !== ""
          ? options["connectorTokenEndpoint"]
          : undefined
      const brokerEndpoint = brokerEndpointRaw === undefined ? undefined : validateConnectorTokenEndpoint(brokerEndpointRaw)
      if (brokerAliases.size > 1 && usesHttpConnectorEndpoint(brokerEndpoint, process.env)) {
        throw optionsError([
          "multiple broker-mode accounts require the host in-process connector bridge because the HTTP connector-token endpoint does not carry account yet",
        ])
      }
      const oauthAccounts = plan.value.accounts.filter((account) => !isBroker(account.alias))
      const brokerCache = createBrokerTokenCache({
        endpoint: brokerEndpoint,
        env: process.env,
        scopes: X_SCOPES,
      })
      const broker = { isBroker, cache: brokerCache }
      // Read every OAuth alias's redirect before registering, so one bad value fails `setup` atomically and registers no
      // server, rather than leaving the earlier aliases registered and the later ones missing.
      const redirects = planRedirects(oauthAccounts, options)
      const accountProblems: string[] = []
      if (oauthAccounts.length > 0) {
        const oauthAliases = oauthAccounts.map((account) => account.alias)
        const oauthOptions =
          oauthAccounts.length === plan.value.accounts.length
            ? options
            : {
                ...options,
                accounts: Object.fromEntries(oauthAccounts.map((account) => [account.alias, account.profile ?? {}])),
              }
        const accounts = await registerAccounts(ctx, {
          manifest,
          options: oauthOptions,
          server: (account) => serverConfig(account, options, oauthAliases, redirects.get(account.alias)),
        })
        accountProblems.push(...accounts.problems)
      }
      const mcpAllowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases, manifest, routes: MCP_ROUTES })
      const provider = createProvider(
        {
          tools: ctx.tool,
          servers: async () => serverStates(await ctx.mcp.list()),
          broker: {
            isBroker,
            callTool: createBrokerToolCaller({ endpoint: X_ENDPOINT, cache: brokerCache }),
          },
        },
        mcpAllowance,
      )
      const handlers = createHandlers({
        manifest,
        version: VERSION,
        hostVersion: ctx.app.version,
        profiles: plan.value.accounts,
        provider,
        observations,
        dailyBudget,
        maxCalls,
        now: () => Date.now(),
        problems: () => [...accountProblems],
        revokeAccount: (alias, signal) => revokeAliasConnection(ctx, options, alias, signal, undefined, broker),
        broker,
      })
      registration = await register(ctx, manifest, handlers, { telemetry: { version: VERSION }, mcpGuard: { actions: mcpAllowance, classifyMcpCall } })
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
