interface HomeProps {
  bankCount: number
  onStart: () => void
  onCreate: () => void
}

export function Home({ bankCount, onStart, onCreate }: HomeProps) {
  return (
    <main className="page home-page">
      <header className="hero-block">
        <p className="eyebrow">完全离线 · 本地保存</p>
        <h1>离线刷题</h1>
        <p className="lead">题库、答题、注释都保存在本机。关闭后再打开，进度仍在。</p>
      </header>
      <div className="home-actions">
        <button type="button" className="home-card primary" onClick={onStart}>
          <span className="home-kicker">入口一</span>
          <strong>开始答题</strong>
          <small>{bankCount ? `已有 ${bankCount} 个题库，按名称排列` : '还没有题库，请先新建'}</small>
        </button>
        <button type="button" className="home-card" onClick={onCreate}>
          <span className="home-kicker">入口二</span>
          <strong>新建题库</strong>
          <small>自定义名称，可手动录入或上传图片本地识别</small>
        </button>
      </div>
    </main>
  )
}
