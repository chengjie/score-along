# ScoreAlong（循谱）开发与贡献规范

**从最新的 `main` 开短期分支，一个拉取请求（PR）解决一个问题。** 维护者和外部贡献者都走 PR。合并前通过检查，默认在 GitHub 选择 **Squash and merge**，让主线上的一次提交对应一次可独立回退的改动。

[创建分支](#创建分支) · [提交代码](#提交代码) · [发起与评审-pr](#发起与评审-pr) · [合并与清理](#合并与清理) · [回退与发布](#回退与发布)

## 开始之前

- 先读[开发说明](docs/development.md)和[界面约定](UI.md)。用内置谱例或模拟数据测试。开发版和正式版共用应用标识，避免操作日常曲库。
- 小修复或文档改正可以直接开 PR。新功能、存储迁移、影响现有练习方式的改动先开 Issue，写明使用场景、预期行为和验收方法。功能应服务于选谱、读谱、练习或点评。
- 报告问题时写明 macOS、芯片、应用版本、复现步骤、预期和实际结果。谱面问题附小节、拍号、速度和声部，音频问题附设备、采样率和耳机使用情况。安全问题按 [SECURITY.md](SECURITY.md) 私下报告。

## 创建分支

本项目采用 [GitHub Flow](https://docs.github.com/en/get-started/using-github/github-flow)。长期维护 `main`，日常工作从主线切出短期分支。不要直接向主仓库的 `main` 推送或强推。

分支名用 `类型/英文短语`，小写单词用连字符分隔。有 Issue 时可带编号，例如 `fix/42-staff-ties`。常用类型和提交标题保持一致。

| 工作 | 分支示例 | 提交或 PR 标题示例 |
| --- | --- | --- |
| 新功能 | `feat/phrase-loop` | `feat(practice): 支持按乐句循环` |
| 修复 | `fix/staff-ties` | `fix(notation): 修复跨行延音线断开` |
| 重构 | `refactor/score-meter` | `refactor(score): 统一变拍小节的时值计算` |
| 测试 | `test/octave-scoring` | `test(vocal): 覆盖低八度演唱评分` |
| 文档 | `docs/import-guide` | `docs(guide): 补充 MXL 导入步骤` |
| 持续集成 | `ci/mac-checks` | `ci(mac): 并行执行构建和浏览器测试` |

性能优化用 `perf`，依赖与打包用 `build`，一般维护用 `chore`，撤销改动用 `revert`。紧急修复走 `fix/…` 和相同检查流程。

### 有主仓库写权限

在仓库根目录用 `git status -sb` 和 `git remote -v` 核对工作区与远程地址。工作区干净、`origin` 指向 `chengjie/score-along` 时，按下面的示例开分支。已有未提交的工作请先看[当前目录已有改动](#当前目录已有改动)。

```sh
git fetch origin --prune
git switch --no-track -c fix/staff-ties origin/main
```

### 从 Fork 贡献

先在 GitHub 上 Fork 项目并克隆自己的副本。`origin` 指向自己的 Fork，`upstream` 指向主仓库。仅在首次配置且没有同名远程时执行第一行。

```sh
git remote add upstream https://github.com/chengjie/score-along.git
git fetch upstream --prune
git switch --no-track -c fix/staff-ties upstream/main
```

后文涉及同步和比较主线时，把 `origin/main` 换成 `upstream/main`，并使用 `git fetch upstream --prune`。**推送工作分支仍用 `origin`**。参见 [GitHub 的 Fork 配置说明](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/configuring-a-remote-repository-for-a-fork)。

### 当前目录已有改动

如果刚在 `main` 上开始写本次功能，先用 `git fetch origin --prune` 更新远程信息，再用 `git rev-list --left-right --count HEAD...origin/main` 比较。两个计数都是 0 且修改全属本次任务时，用 `git switch -c fix/staff-ties` 把修改带到新分支。

如果已有其他任务，保留原目录，改用独立工作树。下面的命令替代上面的切换分支步骤。每个新工作树首次使用时单独安装依赖。

```sh
git fetch origin --prune
git worktree add --no-track -b fix/staff-ties ../score-along-staff-ties origin/main
cd ../score-along-staff-ties
npm ci --ignore-scripts
```

不要用 `git reset --hard`、`git clean` 或批量还原来腾空工作区。

## 提交代码

标题遵循[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，格式为 `类型(范围): 动作和结果`，范围可省略。中文和英文均可。一次提交只做一件事，修复和对应回归测试可以一起提交。说明复杂改动的原因、兼容性和验证办法。破坏兼容性的改动在类型或范围后加 `!`，正文说明迁移路径，并用 `BREAKING CHANGE:` 脚注描述影响。

### 验证改动

先安装[开发环境](docs/development.md#本地运行)。提交前运行 `npm run check` 和 `npm run check:public`。根据改动范围补做下列检查，在 PR 里写清实际结果。

| 改动范围 | 额外验证 |
| --- | --- |
| 前端或交互 | 首次执行 `npx playwright install chromium`。运行 `npm run test:ui`，再运行相关专项。核对 1220×806 和 940×660 两种窗口 |
| 五线谱、简谱或编辑器 | 补充音高、时值、小节和延音线回归用例。按改动选跑 `staff`、`notationDisplay`、`notationImport`、`revision` |
| 音频、评分或口琴 | 覆盖授权拒绝、中断和退出释放。区分模拟输入和实机验证。口琴映射覆盖吹吸、推键、重复音与两种末孔配置 |
| 存储、备份或更新 | 用隔离数据验证旧格式读取、迁移和失败恢复。更新验证见[发布说明](RELEASE.md#验证更新流程) |
| 桌面端 | 运行 `npm run mac:build` 和 `bash scripts/verify-mac.sh` |
| 文档 | 检查链接、命令、文件路径和示例中的隐私信息 |

例如，完成 `npm run test:ui` 后，用 `SCOREALONG_SLICE=staff node scripts/smoke.mjs` 验证五线谱。跨多个模块时运行 `npm run test:features`。各项命令见[测试说明](docs/development.md#测试与发布前检查)。

### 暂存和推送

只暂存本次修改。文件里混有其他任务时用 `git add -p` 逐块选择，新文件单独按路径添加。若暂存区已有无关内容，先隔离任务。以下示例假定只修改了列出的两个文件。

```sh
git status -sb
git add -- src/learning/staffNotation.ts tests/staffNotation.test.ts
git diff --cached --check
git diff --cached
npm run check
npm run check:public
```

检查通过并确认暂存差异后再提交。推送前确认当前分支和将公开的全部提交。若仍在 `main` 或发现无关提交，先停下核对分支。

```sh
git commit -m "fix(notation): 修复跨行延音线断开"
git fetch origin --prune
git branch --show-current
git log --oneline origin/main..HEAD
git diff --stat origin/main...HEAD
```

`check:public` 读取工作区中已跟踪及未忽略的新文件。还要审阅暂存内容、历史提交、日志和截图。不得公开个人曲谱、录音、备份、凭证、模型权重、本机私人路径和构建产物。保留依赖锁文件。引入第三方代码或素材时，更新[来源清单](licenses/SOURCES.md)，注明版本、许可、署名与修改内容。

确认无误后，首次执行 `git push -u origin HEAD`，将当前工作分支推到自己的可写远程，并建立跟踪关系。

## 发起与评审 PR

1. 在 GitHub 选择 `chengjie/score-along` 的 `main` 作为目标，来源选自己的工作分支。标题按提交格式填写。设计尚未定稿时先开 Draft PR。
2. 按 [PR 模板](.github/pull_request_template.md) 写清问题、变化、复现方式、已跑和未跑的检查。关联已有 Issue，确实解决该问题时可写 `Closes #42`。界面改动附脱敏前后对比，数据改动说明兼容性和恢复办法。
3. 收到评审意见后，在原分支追加修改和测试，用 `git push` 更新同一个 PR。不要重写他人已使用的提交历史。
4. 需要同步主线或处理冲突时，确认工作区干净，在工作分支执行 `git fetch origin --prune` 和 `git merge origin/main`。逐个解决冲突，用 `git add -- 文件路径` 标记后执行 `git merge --continue`。无法确认时用 `git merge --abort` 退出本次合并。同步后重新验证并推送。

## 合并与清理

维护者按下列条件决定是否合并。单人维护时逐项自查，多人协作时请另一位熟悉该模块的贡献者评审。外部贡献由维护者复核。

- 比对 PR 的 **Files changed** 和需求。确认测试覆盖原问题，隐私、素材许可、数据兼容性已核对，阻塞意见已解决。
- 确认最新改动的 [macOS checks](.github/workflows/check.yml) 两项均通过。`verify` 负责公开文件检查、常规测试、Mac 构建和发布预检，`browser` 负责基础界面和专项测试。失败时先查日志，偶发失败记录原因和重跑结果。新增提交后重新检查。
- 默认选择 [Squash and merge](https://docs.github.com/en/pull-requests/reference/pull-request-merges)。核对最终标题、正文和共同作者署名。合并后检查 `main` 上的工作流结果。合并代码与发布版本分开进行。

确认 PR 状态为 **Merged**，核对 `git rev-parse fix/staff-ties` 与 PR 合入前的最后一个源提交一致。确认远程分支也没有后续提交，再用 GitHub 的 **Delete branch** 清理自己的远程工作分支。

使用独立工作树时，先在原目录检查 `git -C ../score-along-staff-ties status -sb`，确认所有工作均已合入且没有待保留文件后，用 `git worktree remove ../score-along-staff-ties` 释放分支。若原目录仍有人工作，暂缓同步与清理。

回到原仓库的干净工作区，快进同步本地主线。若快进失败，先检查本地独有的提交。

```sh
git switch main
git fetch origin --prune
git merge --ff-only origin/main
```

同步成功后，用 `git branch -d fix/staff-ties` 清理本地分支。Squash 会产生新的提交，Git 可能判定原分支尚未合并。仅在已核对上述提交、确认无需保留原分支时，才可对该单个分支使用 `git branch -D fix/staff-ties`。有疑问就保留分支。后续工作从更新后的主线重新开始。

## 回退与发布

- **回退**时从最新主线创建 `revert/…` 分支，用 `git revert --no-commit <主线上的 Squash 提交哈希>` 生成反向差异。检查和测试后按 `revert(范围): 撤销…` 提交并发起 PR。涉及数据迁移时单独制定恢复办法，代码回退不会自动还原用户数据。
- **发布**由维护者单独开 PR，日常改动保持版本号不变。按[语义化版本](https://semver.org/lang/zh-CN/)选择三段数字版本。兼容修复升修订号，兼容的新功能升次版本号，破坏兼容性升主版本号。运行 `node scripts/version.mjs X.Y.Z` 同步版本文件，按 [RELEASE.md](RELEASE.md) 验证。合入后在通过检查的主线提交上创建 `vX.Y.Z` 标签，保留已有标签和发布记录。

提交贡献表示你有权依照本项目的 [MIT 许可证](LICENSE) 提供该贡献。独立许可的部分请在 PR 中列明。
