import React, { useEffect, useState } from 'react';
import { ShieldCheck, Users, Server, Save, Mail, CheckCircle2 } from 'lucide-react';
import {
  fetchAllUsersAdmin,
  fetchAppSettings,
  fetchContactMessagesAdmin,
  saveAppSettingsAdmin,
  updateUserRoleAdmin,
} from '../lib/firestoreService';
import type { AppSetting, UserProfile } from '../types';

export function AdminPanel() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [messages, setMessages] = useState<
    Array<{ id: string; name: string; email: string; institution: string; message: string }>
  >([]);
  const [settings, setSettings] = useState<AppSetting>({
    defaultModel: 'gemini-4-hydrogen',
    maxUploadSizeMb: 25,
    supportedSubjects: [],
    maintenanceMode: false,
  });
  const [health, setHealth] = useState<{ ok: boolean; aiConfigured: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [uList, appCfg, msgs, healthRes] = await Promise.all([
          fetchAllUsersAdmin(),
          fetchAppSettings(),
          fetchContactMessagesAdmin(),
          fetch('/api/health').then((r) => r.json()).catch(() => ({ ok: false, aiConfigured: false })),
        ]);
        setUsers(uList);
        setSettings(appCfg);
        setMessages(msgs);
        setHealth(healthRes);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const totalPapers = users.reduce((s, u) => s + (u.papersGeneratedCount || 0), 0);
  const totalDocs = users.reduce((s, u) => s + (u.documentsUploadedCount || 0), 0);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await saveAppSettingsAdmin(settings);
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Administration Console
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Monitor platform usage, manage user roles, configure AI settings, and review inquiries.
        </p>
      </div>

      {/* System Status & Usage KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Registered Accounts</p>
          <p className="text-2xl font-bold mt-1.5 tabular-nums">{loading ? '—' : users.length}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Papers Generated</p>
          <p className="text-2xl font-bold mt-1.5 tabular-nums">{loading ? '—' : totalPapers}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Documents Processed</p>
          <p className="text-2xl font-bold mt-1.5 tabular-nums">{loading ? '—' : totalDocs}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Server & AI Health</p>
          <p className="text-sm font-bold mt-2 flex items-center gap-1.5 text-slate-900 dark:text-white">
            <Server className="w-4 h-4 text-indigo-600" />
            <span>
              {health === null
                ? 'Checking...'
                : health.ok && health.aiConfigured
                  ? 'API & Gemini Ready'
                  : health.ok
                    ? 'API Up (Missing AI Key)'
                    : 'Offline'}
            </span>
          </p>
        </div>
      </div>

      {/* AI & Subject Configuration */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              AI & Platform Configuration
            </h2>
          </div>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              Saved
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
              Active Gemini Model
            </label>
            <input
              type="text"
              value={settings.defaultModel}
              onChange={(e) => setSettings((s) => ({ ...s, defaultModel: e.target.value }))}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-code"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
              Max Upload Size (MB)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.maxUploadSizeMb}
              onChange={(e) =>
                setSettings((s) => ({ ...s, maxUploadSizeMb: Number(e.target.value) || 25 }))
              }
              className="w-full px-3 py-2 tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={settings.maintenanceMode}
                onChange={(e) => setSettings((s) => ({ ...s, maintenanceMode: e.target.checked }))}
                className="rounded border-slate-300 text-indigo-700"
              />
              <span>Maintenance Mode</span>
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save System Config'}</span>
          </button>
        </div>
      </form>

      {/* User Management */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Users className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">User Management</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Name & Email</th>
                <th className="px-4 py-3 font-semibold">Institution</th>
                <th className="px-4 py-3 font-semibold text-right">Papers</th>
                <th className="px-4 py-3 font-semibold text-right">Docs</th>
                <th className="px-4 py-3 font-semibold">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.uid}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900 dark:text-white">{u.displayName}</p>
                    <p className="text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {u.institutionName || '—'}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{u.papersGeneratedCount}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{u.documentsUploadedCount}</td>
                  <td className="px-4 py-3">
                    <select
                      value={u.role}
                      onChange={async (e) => {
                        const newRole = e.target.value as 'educator' | 'student' | 'admin';
                        await updateUserRoleAdmin(u.uid, newRole);
                        setUsers((prev) =>
                          prev.map((item) => (item.uid === u.uid ? { ...item, role: newRole } : item))
                        );
                      }}
                      className="px-2 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    >
                      <option value="educator">Educator</option>
                      <option value="student">Student</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Contact Messages */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Mail className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Recent Contact Inquiries ({messages.length})
          </h2>
        </div>
        {messages.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">No inquiries submitted yet.</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {messages.map((m) => (
              <div key={m.id} className="p-5 text-xs space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  {m.name} ({m.email}) {m.institution ? `· ${m.institution}` : ''}
                </p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{m.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
