import type { Issue, IssueCode } from '@atekos/shared/v2'
import { AppError } from '../../../../shared/errors'

// §14: todo error de MDP2 lleva `issues` que un agente pueda corregir solo; el 413 también.
export const invalid = (code: string, message: string, issues: Issue[], status = 422) =>
	new AppError(status, code, message, issues)

export const issue = (code: IssueCode, message: string, hint: string, path = ''): Issue => ({
	path,
	code,
	message,
	hint,
})

export const quotaExceeded = (message: string, hint: string, status = 422) =>
	invalid('quota_exceeded', message, [issue('limit', message, hint)], status)
