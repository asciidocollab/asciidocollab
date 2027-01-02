"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi, type AdminUser, ApiError, type NamedProject } from "@/lib/api";
import { RemoveUserDialog } from "./remove-user-dialog";
import { type RemovedUser, UserRemovedDialog } from "./user-removed-dialog";

/** Shown on the actions held back while another one is being saved. */
const SAVING = "Saving the last change…";

/** Admin page component for managing users, invitations, and open-registration settings. */
export function UsersClient() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteMessage, setInviteMessage] = useState<{ /** Whether the invite action succeeded or failed. */
  type: "success" | "error"; /** Human-readable feedback message. */
  text: string } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AdminUser | null>(null);
  const [removed, setRemoved] = useState<RemovedUser | null>(null);
  const [openRegistration, setOpenRegistration] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    adminApi.getAdminUsers().then((d) => setUsers(d.users)).catch(() => {});
    adminApi.getAdminSettings().then((s) => setOpenRegistration(s.openRegistration)).catch(() => {});
  }, []);

  async function handleInvite(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setInviteMessage(null);
    setIsSaving(true);
    try {
      await adminApi.inviteUser(inviteEmail);
      setInviteMessage({ type: "success", text: `Invitation sent to ${inviteEmail}` });
      setInviteEmail("");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "UNKNOWN";
      let text = "Failed to send invitation.";
      if (code === "DUPLICATE_EMAIL") text = "Email already registered.";
      else if (code === "INVITATION_ALREADY_PENDING") text = "Pending invitation exists.";
      else if (error instanceof ApiError) text = error.message;
      setInviteMessage({ type: "error", text });
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleAdmin(user: AdminUser) {
    setIsSaving(true);
    try {
      await adminApi.setAdminStatus(user.id, !user.isAdmin);
      setUsers((previous) => previous.map((u) => u.id === user.id ? { ...u, isAdmin: !u.isAdmin } : u));
    } catch (error) {
      alert(error instanceof ApiError ? error.message : "Failed to update admin status");
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmRemove(announced: NamedProject[]) {
    if (!removeTarget) return;
    setIsSaving(true);
    try {
      const takenOver = await adminApi.removeUser(removeTarget.id);
      setUsers((previous) => previous.filter((u) => u.id !== removeTarget.id));
      setRemoveTarget(null);
      if (announced.length > 0 || takenOver.length > 0) setRemoved({ name: removeTarget.displayName, announced, takenOver });
    } catch (error) {
      alert(error instanceof ApiError ? error.message : "Failed to remove user");
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleOpenRegistration() {
    setIsSaving(true);
    const updated = await adminApi.updateAdminSettings({ openRegistration: !openRegistration }).catch(() => null);
    if (updated) setOpenRegistration(updated.openRegistration);
    setIsSaving(false);
  }

  return (
    <div className="space-y-8">
      <h2 className="text-xl font-semibold">User Management</h2>

      <div className="rounded-lg border p-4 flex items-center justify-between">
        <div>
          <p className="font-medium">Open Registration</p>
          <p className="text-sm text-muted-foreground">Allow anyone to self-register</p>
        </div>
        <Button variant={openRegistration ? "default" : "outline"} onClick={toggleOpenRegistration} busy={isSaving}>
          {openRegistration ? "Enabled — click to disable" : "Disabled — click to enable"}
        </Button>
      </div>

      <div className="rounded-lg border p-6 space-y-4">
        <h3 className="text-lg font-medium">Invite User</h3>
        <form onSubmit={handleInvite} className="flex gap-2 items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="inviteEmail">Email address</Label>
            <Input id="inviteEmail" type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="user@example.com" required />
          </div>
          <Button type="submit" busy={isSaving} disabledReason={!inviteEmail && "Enter an email address first"}>
            {isSaving ? "Sending…" : "Send Invitation"}
          </Button>
        </form>
        {inviteMessage && (
          <p role="alert" className={`text-sm ${inviteMessage.type === "success" ? "text-[hsl(var(--success))]" : "text-destructive"}`}>
            {inviteMessage.text}
          </p>
        )}
      </div>

      <div className="rounded-lg border overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left">User</th>
              <th className="px-4 py-3 text-left">Badges</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-b last:border-0">
                <td className="px-4 py-3">
                  <div className="font-medium">{user.displayName}</div>
                  <div className="text-muted-foreground">{user.email}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1 flex-wrap">
                    {user.isAdmin && <span className="rounded px-1 text-xs bg-[hsl(var(--info-bg))] text-[hsl(var(--info))]">Admin</span>}
                    {user.emailVerified ? (
                      <span className="rounded px-1 text-xs bg-[hsl(var(--success-bg))] text-[hsl(var(--success))]">Verified</span>
                    ) : (
                      <span className="rounded px-1 text-xs bg-[hsl(var(--warning-bg))] text-[hsl(var(--warning))]">Unverified</span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2 justify-end">
                    <Button size="toolbar" variant="outline" onClick={() => toggleAdmin(user)} disabledReason={isSaving && SAVING}>
                      {user.isAdmin ? "Remove Admin" : "Make Admin"}
                    </Button>
                    <Button size="toolbar" variant="destructive" opens="dialog" onClick={() => setRemoveTarget(user)} disabledReason={isSaving && SAVING}>
                      Remove
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {removeTarget && (
        <RemoveUserDialog
          key={removeTarget.id}
          user={removeTarget}
          busy={isSaving}
          onClose={() => setRemoveTarget(null)}
          onConfirm={(announced) => void confirmRemove(announced)}
        />
      )}
      {removed && <UserRemovedDialog removed={removed} onClose={() => setRemoved(null)} />}
    </div>
  );
}
