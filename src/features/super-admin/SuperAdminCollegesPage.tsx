import { useEffect, useState } from 'react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { GraduationCap } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Textarea } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import {
  listColleges,
  createCollege,
  updateCollege,
} from '../../services/organizations'
import { logActivity } from '../../services/audit'
import { errorMessage } from '../../utils/format'
import type { College } from '../../types'

export function SuperAdminCollegesPage() {
  const toast = useToast()
  const [colleges, setColleges] = useState<College[] | null>(null)
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<College | null>(null)

  const load = async () => {
    try {
      setError('')
      setColleges(await listColleges())
    } catch (err) {
      setError(errorMessage(err))
      setColleges([])
    }
  }

  useEffect(() => {
    load()
     
  }, [])

  return (
    <div className="content-narrow">
      <PageHeader
        title="Colleges"
        subtitle="Manage the academic hierarchy. Organizations belong to colleges."
        actions={
          <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>
            + New College
          </Button>
        }
      />

      {error && <div className="alert alert-error">{error}</div>}

      {colleges === null ? (
        <Spinner label="Loading colleges…" />
      ) : colleges.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No colleges" subtitle="Create a college, then assign organizations to it." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>College</th>
                <th>Acronym</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {colleges.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="text-strong">{c.name}</div>
                    {c.description && <div className="text-xs text-tertiary">{c.description}</div>}
                  </td>
                  <td><Badge color="blue">{c.acronym}</Badge></td>
                  <td>{c.active === false ? <Badge color="red">Disabled</Badge> : <Badge color="green">Active</Badge>}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <Button size="sm" variant="ghost" onClick={() => { setEditing(c); setEditorOpen(true) }}>Edit</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className={c.active === false ? 'text-success' : 'text-danger'}
                        onClick={async () => {
                          try {
                            await updateCollege(c.id, { active: c.active === false })
                            toast.success(c.active === false ? 'College enabled.' : 'College disabled.')
                            load()
                          } catch (err) {
                            toast.error(errorMessage(err))
                          }
                        }}
                      >
                        {c.active === false ? 'Enable' : 'Disable'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CollegeEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'College updated.' : 'College created.')
          load()
        }}
      />
    </div>
  )
}

function CollegeEditor({
  open,
  onClose,
  editing,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: College | null
  onSaved: () => void
}) {
  const { profile } = useAuth()
  const [name, setName] = useState('')
  const [acronym, setAcronym] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setAcronym(editing?.acronym ?? '')
      setDescription(editing?.description ?? '')
      setError('')
    }
  }, [open, editing])

  const handleSave = async () => {
    if (!name.trim() || !acronym.trim()) {
      setError('Name and acronym are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) {
        await updateCollege(editing.id, { name: name.trim(), acronym: acronym.trim().toUpperCase(), description })
        if (profile) await logActivity({ actor: profile, action: 'Updated college', targetType: 'college', targetId: editing.id, details: name })
      } else {
        await createCollege({ name: name.trim(), acronym: acronym.trim().toUpperCase(), description })
        if (profile) await logActivity({ actor: profile, action: 'Created college', targetType: 'college', details: name })
      }
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit College' : 'New College'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create college'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="College name" name="cl-name" required value={name} onChange={(e) => setName(e.target.value)} />
      <Input label="Acronym" name="cl-acr" required value={acronym} onChange={(e) => setAcronym(e.target.value)} />
      <Textarea label="Description" name="cl-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
    </Modal>
  )
}
