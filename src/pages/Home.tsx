interface HomeProps {
  bankCount: number
  onStart: () => void
  onCreate: () => void
  onWrongBook: () => void
  onFavorites: () => void
  onSettings: () => void
}

export function Home({ bankCount, onStart, onCreate, onWrongBook, onFavorites, onSettings }: HomeProps) {
  return (
    <main className="page home-page">
      <header className="hero-block">
        <p className="eyebrow">完全离线 · 本地保存</p>
        <h1>离线刷题</h1>
        <p className="lead">题库、答题、注释都保存在本机。关闭后再打开，进度仍在。</p>
      </header>
      <div className="home-actions">
        <button type="button" className="home-card primary" onClick={onStart}>
          <strong>开始答题</strong>
          <small>{bankCount ? `已有 ${bankCount} 个题库，按名称排列` : '还没有题库，请先新建'}</small>
        </button>
        <button type="button" className="home-card" onClick={onCreate}>
          <strong>新建题库</strong>
          <small>自定义名称，每次添加题目都可识别图片或手动录入</small>
        </button>
        <button type="button" className="home-card" onClick={onWrongBook}>
          <strong>错题本</strong>
          <small>只保存错题编号，题目、答案和注释仍与原题库同步</small>
        </button>
        <button type="button" className="home-card" onClick={onFavorites}>
          <strong>收藏题目</strong>
          <small>按题库查看已收藏的题目，可顺序或乱序练习</small>
        </button>
        <button type="button" className="home-card" onClick={onSettings}>
          <strong>设置</strong>
          <small>可选配置 AI 解析。关闭后不影响离线刷题</small>
        </button>
      </div>
    </main>
  )
}
