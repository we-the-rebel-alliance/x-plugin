// Independently authored complete answers for the X synthetic fixture mutations.
//
// This oracle is intentionally separate from the fixture adapter: it derives every answer from the caller arguments and
// the initial fixture state only, so an adapter that returns a stale or shared id fails even when its state changes.
const string = (args: Readonly<Record<string, unknown>>, key: string): string => {
  const value = args[key]
  if (typeof value !== "string") throw new Error(`expected string argument ${key}`)
  return value
}

/** The complete expected provider answer for one positive raw X mutation from the initial fixture state. */
export function expectedXAnswer(tool: string, args: Readonly<Record<string, unknown>>): unknown {
  switch (tool) {
    case "accept_chat_message_request":
      return { data: { id: string(args, "id"), status: "accepted" } }
    case "archive_chat_conversation":
      return { data: { id: string(args, "id"), archived: true } }
    case "article_create_draft":
      return { data: { id: "article_9501" } }
    case "chat_media_upload_append":
      return { data: { id: string(args, "upload_id"), chunks: 1 } }
    case "chat_media_upload_finalize":
      return { data: { id: string(args, "upload_id"), status: "finalized" } }
    case "chat_media_upload_initialize":
      return { data: { id: "981101", status: "initialized" } }
    case "create_lists":
      return { data: { id: "920001" } }
    case "create_source":
      return { data: { id: "930101" } }
    case "create_users_bookmark":
      return { data: { bookmarked: true } }
    case "create_users_bookmark_folder":
      return { data: { id: "940101" } }
    case "follow_list":
      return { data: { following: true } }
    case "get_chat_message_request":
      return { data: { id: string(args, "id"), status: "pending", seen: true } }
    case "mark_chat_conversation_unread":
      return { data: { id: string(args, "id"), unread: true } }
    case "media_upload":
      return { data: { id: "983001", status: "uploaded" } }
    case "pin_list":
      return { data: { pinned: true } }
    case "unarchive_chat_conversation":
      return { data: { id: string(args, "id"), archived: false } }
    case "unfollow_list":
      return { data: { following: false } }
    case "unpin_list":
      return { data: { pinned: false } }
    case "update_lists":
      return { data: { id: string(args, "id") } }
    case "update_source":
      return { data: { id: string(args, "id") } }
    case "cancel_scheduled_call":
      return { data: { id: string(args, "id"), cancelled: true } }
    case "create_posts":
      return { data: { id: "9901" } }
    case "create_scheduled_broadcast":
      return { data: { id: "950101" } }
    case "go_live_scheduled_broadcast":
      return { data: { id: string(args, "id"), live: true } }
    case "mark_chat_conversation_read":
      return { data: { id: string(args, "id"), unread: false } }
    case "respond_to_scheduled_call":
      return { data: { id: string(args, "id"), response: string(args, "response") } }
    case "schedule_call":
      return { data: { id: "960101" } }
    case "send_chat_message":
      return { data: { id: string(args, "id"), message_id: string(args, "message_id") } }
    case "send_chat_typing_indicator":
      return { data: { typing: true } }
    case "update_scheduled_broadcast":
      return { data: { id: string(args, "id") } }
    case "update_scheduled_call":
      return { data: { id: string(args, "id") } }
    case "delete_scheduled_broadcast":
      return { data: { id: string(args, "id"), deleted: true } }
    case "delete_source":
      return { data: { id: string(args, "id"), deleted: true } }
    case "delete_users_bookmark":
      return { data: { bookmarked: false } }
    case "remove_chat_moderator":
      return { data: { removed: true } }
    case "remove_lists_member_by_user_id":
      return { data: { removed: true } }
    case "chat_media_download":
      return { data: { id: string(args, "media_id"), downloaded: true } }
    case "add_chat_moderator":
      return { data: { added: true } }
    case "add_conversation_keys": {
      const keys = args["keys"]
      return { data: { conversation_id: string(args, "conversation_id"), keys: 1 + (Array.isArray(keys) ? keys.length : 0) } }
    }
    case "add_lists_member":
      return { data: { added: true } }
    case "mute_broadcast_chat_user":
      return { data: { muted: true } }
    case "unmute_broadcast_chat_user":
      return { data: { muted: false } }
    case "users_id_block":
      return { data: { blocked: true } }
    case "users_id_unblock":
      return { data: { blocked: false } }
    default:
      throw new Error(`no independent answer for ${tool}`)
  }
}
