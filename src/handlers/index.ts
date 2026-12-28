// The plugin's one handler table. `src/index.ts` passes it to `contract.register`, which wires every door from it.
//
// The plugin's own methods are the reads `status`, `accounts_list`, `probe`, `events_list` and `dms_inbox`, the
// `x.revoke` pair, and the seven preview-then-commit actions in `./actions.ts`. X's 101 MCP tools are declared in the
// manifest as `mcp:<tool>` and have no handler: the vendor's server owns them.
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createReadCache, type ReadCache } from "../provider/cache.js"
import { createDailyBudget, type DailyBudget } from "../provider/daily-budget.js"
import type { Provider } from "../provider/index.js"
import type { CostAuthority } from "./paid.js"
import {
  commitArticleDraftHandler,
  commitBookmarkAddHandler,
  commitBookmarkRemoveHandler,
  commitChatArchiveHandler,
  commitChatReadHandler,
  commitChatSendHandler,
  commitPostCreateHandler,
  planArticleDraftHandler,
  planBookmarkAddHandler,
  planBookmarkRemoveHandler,
  planChatArchiveHandler,
  planChatReadHandler,
  planChatSendHandler,
  planPostCreateHandler,
} from "./actions.js"
import { accountsListHandler } from "./accounts_list.js"
import { dmsInboxHandler } from "./dms_inbox.js"
import { eventsListHandler } from "./events_list.js"
import { probeHandler } from "./probe.js"
import { planRevokeHandler, revokeHandler } from "./revoke.js"
import { statusHandler } from "./status.js"

interface HandlerDeps {
  readonly manifest: Manifest
  readonly version: string
  readonly hostVersion: string
  readonly profiles: Parameters<typeof statusHandler>[0]["profiles"]
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly dailyBudget?: DailyBudget | undefined
  /** Reviewed X pricing, finite bound and current ceiling from a trusted host; absent on plain OpenCode. */
  readonly cost?: CostAuthority | undefined
  readonly maxCalls: number
  readonly now: () => number
  readonly problems: () => readonly string[]
  readonly revokeAccount?: ((alias: string, signal: AbortSignal) => Promise<void>) | undefined
  readonly broker?: Parameters<typeof statusHandler>[0]["broker"]
}

/** Every handler, by the method name the manifest declares. */
export function createHandlers(deps: HandlerDeps): HandlerTable {
  const readCache = deps.readCache ?? createReadCache({ now: deps.now })
  const dailyBudget = deps.dailyBudget ?? createDailyBudget({ now: deps.now })
  const withCache = { ...deps, readCache, dailyBudget }
  const actions = {
    manifest: deps.manifest,
    provider: deps.provider,
    observations: deps.observations,
    readCache,
    cost: deps.cost,
    now: deps.now,
  }
  return {
    status: statusHandler(deps),
    accounts_list: accountsListHandler(withCache),
    probe: probeHandler(withCache),
    events_list: eventsListHandler(withCache),
    dms_inbox: dmsInboxHandler(withCache),
    plan_revoke: planRevokeHandler(),
    revoke: revokeHandler(withCache),
    plan_post_create: planPostCreateHandler(actions),
    commit_post_create: commitPostCreateHandler(actions),
    plan_chat_send: planChatSendHandler(actions),
    commit_chat_send: commitChatSendHandler(actions),
    plan_bookmark_add: planBookmarkAddHandler(actions),
    commit_bookmark_add: commitBookmarkAddHandler(actions),
    plan_bookmark_remove: planBookmarkRemoveHandler(actions),
    commit_bookmark_remove: commitBookmarkRemoveHandler(actions),
    plan_chat_read: planChatReadHandler(actions),
    commit_chat_read: commitChatReadHandler(actions),
    plan_chat_archive: planChatArchiveHandler(actions),
    commit_chat_archive: commitChatArchiveHandler(actions),
    plan_article_draft: planArticleDraftHandler(actions),
    commit_article_draft: commitArticleDraftHandler(actions),
  }
}
