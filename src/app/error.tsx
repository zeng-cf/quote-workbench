"use client";

export default function AppError({ reset }: { reset: () => void }) {
  return <section className="panel mx-auto max-w-xl p-6" role="alert">
    <h1 className="text-lg font-semibold">服务暂不可用</h1>
    <p className="my-3 text-sm">无法读取工作区数据。请稍后重试；若持续失败，请联系管理员检查 PostgreSQL 及初始化状态。</p>
    <button type="button" className="field" onClick={reset}>重试</button>
  </section>;
}
