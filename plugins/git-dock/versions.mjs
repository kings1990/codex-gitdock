export const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
export const githubRepository = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/codex-gitdock$/i

export function newer(version, current) {
  if (typeof version !== 'string' || !stableVersion.test(version)) return false
  const parts = current.split('.').map(Number)
  for (const [i, n] of version.split('.').map(Number).entries()) {
    if (n !== parts[i]) return n > parts[i]
  }
  return false
}
