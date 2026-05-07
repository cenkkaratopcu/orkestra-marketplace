'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { api } from '../../lib/api';

interface UserRow {
  id: string;
  email: string;
  role: 'user' | 'publisher' | 'admin';
  approvedPublisher: boolean;
  createdAt: string;
}

export default function UsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [err, setErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: UserRow[] }>('/admin/users');
      setUsers(r.items);
      setErr(undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/HTTP 401/.test(msg)) {
        router.push('/login');
        return;
      }
      setErr(msg);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  const update = async (id: string, body: { role?: string; approvedPublisher?: boolean }) => {
    try {
      await api(`/admin/users/${id}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const filtered = search
    ? users.filter((u) => u.email.toLowerCase().includes(search.toLowerCase()))
    : users;

  return (
    <div>
      <div className="section-h">
        <div>
          <h2>Users</h2>
          <div className="desc">Rol & publisher onay yönetimi.</div>
        </div>
        <input
          placeholder="email ara..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 280 }}
        />
      </div>

      {err && <div className="card error" style={{ marginBottom: 12 }}>{err}</div>}

      {loading ? (
        <div className="empty"><div className="spinner" /></div>
      ) : filtered.length === 0 ? (
        <div className="card empty">Kullanici bulunamadi.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Publisher Onay</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="avatar" style={{ width: 26, height: 26, fontSize: 12 }}>
                        {u.email.slice(0, 1).toUpperCase()}
                      </div>
                      <div>
                        <div>{u.email}</div>
                        <div className="code muted">{u.id.slice(0, 8)}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <select
                      value={u.role}
                      onChange={(e) => update(u.id, { role: e.target.value })}
                      style={{ width: 140 }}
                    >
                      <option value="user">user</option>
                      <option value="publisher">publisher</option>
                      <option value="admin">admin</option>
                    </select>
                    <span className={`role-badge ${u.role}`} style={{ marginLeft: 8 }}>
                      {u.role}
                    </span>
                  </td>
                  <td>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={u.approvedPublisher}
                        onChange={(e) => update(u.id, { approvedPublisher: e.target.checked })}
                        style={{ width: 'auto' }}
                      />
                      <span className={u.approvedPublisher ? 'ok' : 'muted'}>
                        {u.approvedPublisher ? 'onayli' : 'onaysiz'}
                      </span>
                    </label>
                  </td>
                  <td className="muted">{new Date(u.createdAt).toLocaleDateString('tr-TR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
