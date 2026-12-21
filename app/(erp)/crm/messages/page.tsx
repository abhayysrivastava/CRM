import { getCurrentUser, canCreateGroup } from "@/lib/rbac";
import { getConversations } from "@/lib/queries/messages";
import { getBroadcastGroups } from "@/lib/queries/broadcast";
import { getGroupsForUser } from "@/lib/queries/groups";
import { MessagesClient } from "@/components/messages/MessagesClient";

export const dynamic = "force-dynamic";

export default async function MessagesPage({
  searchParams,
}: {
  searchParams?: { with?: string; group?: string };
}) {
  const user = (await getCurrentUser())!;
  const [conversations, broadcastGroups, groups] = await Promise.all([
    getConversations(user.id),
    getBroadcastGroups(user),
    getGroupsForUser(user.id),
  ]);
  return (
    <div className="h-full min-h-0">
      <MessagesClient
        meId={user.id}
        initialConversations={conversations}
        broadcastGroups={broadcastGroups}
        initialGroups={groups}
        canCreateGroups={canCreateGroup(user.role)}
        initialWith={searchParams?.with ?? null}
        initialGroup={searchParams?.group ?? null}
      />
    </div>
  );
}
