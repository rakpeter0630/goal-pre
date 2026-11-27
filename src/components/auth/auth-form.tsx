'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { signIn, signUp, type AuthFormState } from '@/server/auth-actions';

const INITIAL: AuthFormState = { error: null, message: null };

function Field({ id, label, type, autoComplete, error, minLength }: { id: string; label: string; type: string; autoComplete: string; error?: string | undefined; minLength?: number }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} type={type} autoComplete={autoComplete} required minLength={minLength} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} />
      {error ? <p id={`${id}-error`} className="text-xs text-red-300">{error}</p> : null}
    </div>
  );
}

export function AuthForm({ mode, next }: { mode: 'login' | 'register'; next?: string | undefined }) {
  const [state, action, pending] = useActionState(mode === 'login' ? signIn : signUp, INITIAL);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.message ? <Alert tone="success">{state.message}</Alert> : null}
      {mode === 'register' ? <Field id="displayName" label="Display name" type="text" autoComplete="nickname" error={errors['displayName']} /> : null}
      <Field id="email" label="Email" type="email" autoComplete="email" error={errors['email']} />
      <Field id="password" label="Password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} error={errors['password']} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <Button type="submit" className="w-full" disabled={pending} aria-busy={pending}>
        {pending ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {mode === 'login' ? (
          <>No account? <Link href="/register" className="text-primary hover:underline">Create one</Link></>
        ) : (
          <>Already registered? <Link href="/login" className="text-primary hover:underline">Sign in</Link></>
        )}
      </p>
    </form>
  );
}
