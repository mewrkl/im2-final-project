import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { listStaff, createStaff, updateStaff, setStaffActive } from '../api/staff.js';
import { ApiError } from '../api/client.js';
import { formatDate } from '../lib/format.js';
import Table from '../components/Table.jsx';
import Modal from '../components/Modal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Button from '../components/Button.jsx';
import Spinner from '../components/Spinner.jsx';
import Field from '../components/form/Field.jsx';
import TextInput from '../components/form/TextInput.jsx';
import PasswordInput from '../components/form/PasswordInput.jsx';
import Select from '../components/form/Select.jsx';
import FormActions from '../components/form/FormActions.jsx';
import { useToast } from '../context/ToastContext.jsx';

const EMPTY_FORM = {
  full_name: '',
  username: '',
  role: '',
  password: '',
  confirmPassword: '',
};

export default function Staff() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit'
  const [editingStaff, setEditingStaff] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [confirmTarget, setConfirmTarget] = useState(null); // staff row pending activate/deactivate
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listStaff();
      setStaff(rows);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load staff accounts. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  function openCreateModal() {
    setEditingStaff(null);
    setForm(EMPTY_FORM);
    setResetPasswordOpen(false);
    setFieldErrors({});
    setFormError('');
    setModalMode('create');
  }

  function openEditModal(row) {
    setEditingStaff(row);
    setForm({
      full_name: row.full_name,
      username: row.username,
      role: row.role,
      password: '',
      confirmPassword: '',
    });
    setResetPasswordOpen(false);
    setFieldErrors({});
    setFormError('');
    setModalMode('edit');
  }

  function closeModal() {
    if (submitting) return;
    setModalMode(null);
  }

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  const isOwnRow = (row) => row.staff_id === user?.staff_id;
  const isEditingOwnAccount = modalMode === 'edit' && editingStaff && isOwnRow(editingStaff);

  function validate() {
    const errors = {};
    if (!form.full_name.trim()) errors.full_name = 'Full name is required.';
    if (!form.role) errors.role = 'Role is required.';

    if (modalMode === 'create') {
      if (!form.username.trim()) errors.username = 'Username is required.';
      else if (form.username.trim().length < 3) errors.username = 'Username must be at least 3 characters.';
      else if (/\s/.test(form.username.trim())) errors.username = 'Username must not contain spaces.';

      if (form.password.length < 8 || form.password.length > 72) {
        errors.password = 'Password must be 8-72 characters.';
      } else if (form.password !== form.confirmPassword) {
        errors.confirmPassword = 'Passwords do not match.';
      }
    } else if (resetPasswordOpen) {
      if (form.password.length < 8 || form.password.length > 72) {
        errors.password = 'Password must be 8-72 characters.';
      } else if (form.password !== form.confirmPassword) {
        errors.confirmPassword = 'Passwords do not match.';
      }
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      if (modalMode === 'create') {
        await createStaff({
          full_name: form.full_name.trim(),
          username: form.username.trim(),
          role: form.role,
          password: form.password,
        });
        showToast('Staff account added');
      } else {
        const payload = { full_name: form.full_name.trim(), role: form.role };
        if (resetPasswordOpen && form.password) {
          payload.password = form.password;
        }
        await updateStaff(editingStaff.staff_id, payload);
        showToast('Changes saved');
      }
      setModalMode(null);
      await loadStaff();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFieldErrors((prev) => ({ ...prev, username: err.message }));
      } else if (err instanceof ApiError && (err.status === 400 || err.status === 422)) {
        setFormError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function openConfirm(event, row) {
    event.stopPropagation();
    setConfirmError('');
    setConfirmTarget(row);
  }

  async function handleConfirmToggle() {
    if (!confirmTarget) return;
    setConfirmPending(true);
    setConfirmError('');
    try {
      await setStaffActive(confirmTarget.staff_id, !confirmTarget.is_active);
      setConfirmTarget(null);
      await loadStaff();
    } catch (err) {
      setConfirmError(err instanceof ApiError ? err.message : 'Could not update this account. Please try again.');
    } finally {
      setConfirmPending(false);
    }
  }

  const columns = [
    {
      key: 'full_name',
      header: 'Full name',
      render: (row) => <span className="font-medium text-gray-900">{row.full_name}</span>,
    },
    { key: 'username', header: 'Username', render: (row) => <span className="text-gray-500">{row.username}</span> },
    { key: 'role', header: 'Role', render: (row) => <StatusBadge value={row.role} kind="role" /> },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge value={row.is_active ? 'Active' : 'Inactive'} />,
    },
    { key: 'created_at', header: 'Created', render: (row) => formatDate(row.created_at) },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        isOwnRow(row) ? (
          <span className="text-xs text-gray-400">You can't change your own access</span>
        ) : (
          <Button
            variant={row.is_active ? 'secondary' : 'primary'}
            className="px-3 py-1.5 text-xs"
            onClick={(event) => openConfirm(event, row)}
          >
            {row.is_active ? 'Deactivate' : 'Reactivate'}
          </Button>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Staff</h1>
          <p className="mt-0.5 text-sm text-gray-500">Accounts, roles, and access for everyone at the shop.</p>
        </div>
        <Button variant="primary" onClick={openCreateModal}>
          New Staff
        </Button>
      </div>

      {loadError && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : (
        <Table
          columns={columns}
          rows={staff}
          rowKey="staff_id"
          onRowClick={openEditModal}
          rowClassName={(row) => (row.is_active ? '' : 'opacity-60')}
          emptyMessage="No staff accounts yet."
        />
      )}

      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={modalMode === 'create' ? 'New Staff' : 'Edit Staff'}
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {formError}
            </div>
          )}

          <Field label="Full name" required error={fieldErrors.full_name}>
            <TextInput
              value={form.full_name}
              onChange={(e) => updateField('full_name', e.target.value)}
              disabled={submitting}
            />
          </Field>

          <Field
            label="Username"
            required={modalMode === 'create'}
            error={fieldErrors.username}
          >
            <TextInput
              value={form.username}
              onChange={(e) => updateField('username', e.target.value)}
              disabled={submitting || modalMode === 'edit'}
              placeholder={modalMode === 'edit' ? undefined : 'e.g. jcruz'}
            />
          </Field>
          {modalMode === 'edit' && (
            <p className="-mt-3 text-xs text-gray-500">
              Username can't be changed. Fix a typo by deactivating this account and creating a new one.
            </p>
          )}

          <Field label="Role" required error={fieldErrors.role}>
            <Select
              enumKey="staffRole"
              placeholder="Select role"
              value={form.role}
              onChange={(e) => updateField('role', e.target.value)}
              disabled={submitting || isEditingOwnAccount}
            />
          </Field>
          {isEditingOwnAccount && (
            <p className="-mt-3 text-xs text-gray-500">You can't change your own role.</p>
          )}

          {modalMode === 'create' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Password" required error={fieldErrors.password}>
                <PasswordInput
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => updateField('password', e.target.value)}
                  disabled={submitting}
                />
              </Field>
              <Field label="Confirm password" required error={fieldErrors.confirmPassword}>
                <PasswordInput
                  autoComplete="new-password"
                  value={form.confirmPassword}
                  onChange={(e) => updateField('confirmPassword', e.target.value)}
                  disabled={submitting}
                />
              </Field>
            </div>
          ) : (
            <div className="border-t border-gray-100 pt-4">
              {resetPasswordOpen ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-gray-700">Reset password</span>
                    <button
                      type="button"
                      onClick={() => {
                        setResetPasswordOpen(false);
                        updateField('password', '');
                        updateField('confirmPassword', '');
                      }}
                      className="text-xs font-medium text-accent-600 hover:text-accent-700"
                      disabled={submitting}
                    >
                      Cancel reset
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="New password" required error={fieldErrors.password}>
                      <PasswordInput
                        autoComplete="new-password"
                        value={form.password}
                        onChange={(e) => updateField('password', e.target.value)}
                        disabled={submitting}
                      />
                    </Field>
                    <Field label="Confirm new password" required error={fieldErrors.confirmPassword}>
                      <PasswordInput
                        autoComplete="new-password"
                        value={form.confirmPassword}
                        onChange={(e) => updateField('confirmPassword', e.target.value)}
                        disabled={submitting}
                      />
                    </Field>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setResetPasswordOpen(true)}
                  className="text-sm font-medium text-accent-600 hover:text-accent-700"
                  disabled={submitting}
                >
                  Reset password
                </button>
              )}
            </div>
          )}

          <FormActions onCancel={closeModal} pending={submitting} submitLabel="Save" />
        </form>
      </Modal>

      <Modal
        open={confirmTarget !== null}
        onClose={() => !confirmPending && setConfirmTarget(null)}
        title={confirmTarget?.is_active ? 'Deactivate account?' : 'Reactivate account?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmTarget(null)} disabled={confirmPending}>
              Cancel
            </Button>
            <Button
              variant={confirmTarget?.is_active ? 'danger' : 'primary'}
              loading={confirmPending}
              onClick={handleConfirmToggle}
            >
              {confirmTarget?.is_active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm text-gray-600">
            {confirmTarget?.is_active
              ? `${confirmTarget?.full_name} will no longer be able to sign in.`
              : `${confirmTarget?.full_name} will be able to sign in again.`}
          </p>
          {confirmTarget?.is_active && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700 ring-1 ring-inset ring-amber-600/20">
              Blocks their next login — an already-open session lasts until it expires.
            </p>
          )}
          {confirmError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
              {confirmError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
