/**
 * Per-call classification for X's metered pass-through mutation tools.
 *
 * Every X call is metered to the app's developer account, so every restored write, send, delete, export and admin
 * tool spends quota and must ask freshly even under an allow rule. The seven vendor tools that belong to a declared
 * action also ask every time; the action shows more before you decide.
 */
type MethodClass = "read" | "write" | "send" | "share" | "delete" | "admin" | "export"

const METERED_CLASSES: Readonly<Record<string, MethodClass>> = {
  accept_chat_message_request: "write",
  chat_media_upload_append: "write",
  chat_media_upload_finalize: "write",
  chat_media_upload_initialize: "write",
  create_lists: "write",
  create_source: "write",
  create_users_bookmark_folder: "write",
  follow_list: "write",
  get_chat_message_request: "write",
  mark_chat_conversation_unread: "write",
  media_upload: "write",
  pin_list: "write",
  unarchive_chat_conversation: "write",
  unfollow_list: "write",
  unpin_list: "write",
  update_lists: "write",
  update_source: "write",
  cancel_scheduled_call: "send",
  create_scheduled_broadcast: "send",
  go_live_scheduled_broadcast: "send",
  respond_to_scheduled_call: "send",
  schedule_call: "send",
  send_chat_typing_indicator: "send",
  update_scheduled_broadcast: "send",
  update_scheduled_call: "send",
  delete_scheduled_broadcast: "delete",
  delete_source: "delete",
  remove_chat_moderator: "delete",
  remove_lists_member_by_user_id: "delete",
  chat_media_download: "export",
  add_chat_moderator: "admin",
  add_conversation_keys: "admin",
  add_lists_member: "admin",
  mute_broadcast_chat_user: "admin",
  unmute_broadcast_chat_user: "admin",
  users_id_block: "admin",
  users_id_unblock: "admin",
}

/** Classify one metered raw tool as forced, so a rule alone never runs a metered call silently. */
export function classifyMcpCall(toolName: string): { readonly class: MethodClass; readonly forced: true } | undefined {
  const cls = METERED_CLASSES[toolName]
  return cls === undefined ? undefined : { class: cls, forced: true }
}
