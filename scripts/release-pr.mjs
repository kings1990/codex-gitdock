import { appendFileSync, readFileSync } from 'node:fs'

const { GITHUB_OUTPUT, GITHUB_REPOSITORY, GITHUB_SHA } = process.env

function resolve(pages) {
  // Associated PRs can also contain the commit without being the PR that merged it.
  const matches = pages.flat().filter(pr => pr.merged_at && pr.merge_commit_sha === GITHUB_SHA &&
    pr.base.ref === 'main' && pr.base.repo.full_name === GITHUB_REPOSITORY)
  if (matches.length > 1) throw Error('Multiple merged PRs for ' + GITHUB_SHA)
  const [pr] = matches
  if (!pr) return console.log('No merged PR into main for ' + GITHUB_SHA + '; skipping release')

  const labels = new Set(pr.labels.map(label => label.name.toLowerCase()))
  if (labels.has('skip-release')) return console.log('Skipping release for PR #' + pr.number)

  const bump = labels.has('major') ? 'major' : labels.has('minor') ? 'minor' : 'patch'
  appendFileSync(GITHUB_OUTPUT, 'bump=' + bump + '\n')
  console.log('PR #' + pr.number + ': ' + bump)
}

resolve(JSON.parse(readFileSync(0, 'utf8')))
