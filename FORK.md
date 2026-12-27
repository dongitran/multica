# About this fork

| Branch | Holds |
| -- | -- |
| `main` | A mirror of `multica-ai/multica`. Never commit here. |
| `master` | The default branch: `main` plus the changes of this fork. |

## Pull from upstream

```bash
git fetch upstream --tags
git push origin upstream/main:main
git switch master && git pull
git switch -c sync/upstream
git merge upstream/main     # open a pull request against master
```

Merge the pull request with a merge commit, not a squash, so that the next sync only brings what is new.

## Actions

The upstream workflows are disabled in the repository settings and their files are left untouched. A workflow that
upstream adds later starts enabled: disable it after the sync.

`.github/workflows/fork-images.yml` is the only workflow of the fork. It tests every pull request and, on `master`,
publishes `ghcr.io/dongitran/multica-backend`, `multica-web` and `multica-collab`.

## Run these images

Set these next to `docker-compose.selfhost.yml` of the same commit, in `.env`:

```bash
MULTICA_BACKEND_IMAGE=ghcr.io/dongitran/multica-backend
MULTICA_WEB_IMAGE=ghcr.io/dongitran/multica-web
MULTICA_COLLAB_IMAGE=ghcr.io/dongitran/multica-collab
MULTICA_IMAGE_TAG=<version printed by the workflow>
```
