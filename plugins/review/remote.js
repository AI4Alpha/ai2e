/**
 * review Remote 服务（Loader 行 `review-remote`，name '@dsh-local/review/remote'）。
 * 实现见 lib/host/remote-core.js；这里只接上 Typert 协议包（peerDependency，由 DSH 安装提供）。
 * 行配置：{ root?: string（审核单存放根目录，绝对路径，默认 $DSH_HOME/review）, reviewer?: { provider?, auto?, timeoutSeconds? },
 *   notifyOnApprove?: boolean（默认 true）, scan?: { enabled?: boolean（默认 true）, intervalMinutes?: number（默认 30）}, guidance?: { enabled?: boolean, types?: string[] } }
 */
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defineReviewRemote } from './lib/host/remote-core.js'

export default defineReviewRemote({ Base: TypertRemoteService, Remote })
