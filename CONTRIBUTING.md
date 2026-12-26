# Contributing

Thank you for helping. Please be friendly: behind every report and every answer is a person.

## Where things are

- **The work happens on Forgejo:** https://forgejo.skyfar.de/SkyfaR/ItemLogistics. Everybody can read the code, the issues and the
  pull requests there, without an account. Accounts for others are not offered.
- **Reports, wishes, questions and patches go to GitHub:**
  [open an issue](https://github.com/ItemLogistics/ItemLogistics/issues/new/choose). What is accepted gets an issue on Forgejo with
  a link to yours. When a release has it, your issue says so and is closed.
- **Security holes go only into the private form:** [SECURITY.md](https://github.com/ItemLogistics/ItemLogistics/blob/master/SECURITY.md).

## Send a patch

Pull requests on GitHub are off: the code there stands still between releases, and nothing can be merged there. A patch comes as a
file instead.

1. For anything bigger than a small repair, ask first, so that no work is done for nothing.
2. Start from the newest code, which is on Forgejo:

   ```bash
   git clone https://forgejo.skyfar.de/SkyfaR/ItemLogistics.git
   ```

3. Make the change with its tests. How to build and test:
   [docs/development.md](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/src/branch/master/docs/development.md). New software from
   others needs a reason, a licence that fits and an entry in `NOTICES.md`.
4. Commit it, and write the patch into a file that ends in `.txt`, as GitHub does not take every file that ends in `.patch`:

   ```bash
   git format-patch --stdout origin/master > my-change.txt
   git merge-base origin/master HEAD    # the commit it starts from
   ```

5. Attach the file to the form
   [Question or patch](https://github.com/ItemLogistics/ItemLogistics/issues/new?template=question.md) and name the commit it starts
   from. The file holds the name and the mail address of your commits, and everybody can read it.

A patch that is taken goes onto Forgejo with your name as its author. Whatever you send is under the
[MIT licence](https://github.com/ItemLogistics/ItemLogistics/blob/master/LICENSE) of the project, and you must have the right to
give it.

## Numbers of issues

- `#12` in a commit, a comment or a document always means issue or pull request 12 on Forgejo. An issue on GitHub is written with its
  full address.
- Write no "closes", "fixes" or "resolves" before a number in a commit: GitHub would close its own issue with that number.

## For maintainers

- Read a change from outside **completely** before its branch is pushed to Forgejo, above all `.forgejo/`, scripts and package files:
  from that moment it runs on our own runners, with what the workflows may read.
- Never copy branches from GitHub automatically.
- Nothing about a security hole that is still open goes into the public repository: no branch, no commit, no text. The repair is
  prepared in private and becomes public together with its release.
