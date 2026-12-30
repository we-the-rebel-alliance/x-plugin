/**
 * Routes for X's action-backed pass-through MCP tools.
 *
 * Each raw X tool that backs a declared action is mapped to that action. Direct calls to the vendor's own tool ask
 * every time (the action shows more before you decide), and `read-only` still refuses every mutating call. A commit's
 * own fresh inner call is allowed through `McpActionAllowance.dispatch` while the commit is in flight, so a commit asks
 * once in total.
 */
export const MCP_ROUTES: Readonly<Record<string, string>> = {
  create_posts: "x.post-create",
  send_chat_message: "x.chat-send",
  create_users_bookmark: "x.bookmark-add",
  delete_users_bookmark: "x.bookmark-remove",
  mark_chat_conversation_read: "x.chat-read",
  archive_chat_conversation: "x.chat-archive",
  unarchive_chat_conversation: "x.chat-unarchive",
  mark_chat_conversation_unread: "x.chat-unread",
  article_create_draft: "x.article-draft",
}
