import { execFileSync } from 'node:child_process'

// Since Git 2.56, pushing to a matching URL can update local tracking refs.
// Fetch from the bare repository instead so the client still needs to fetch.
export function advanceRemote(remote, source, ref, branch) {
  execFileSync('git', ['fetch', source, ref + ':refs/heads/' + branch], { cwd: remote, stdio: 'pipe' })
}
