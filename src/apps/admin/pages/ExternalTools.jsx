export default function ExternalTools() {
    return (
        <div className="workspace-dashboard">
            <h1 className="workspace-title">外部ツール</h1>
            <div className="workspace-grid">
                {["production", "staging"].map((dataset) => {
                    const production = dataset === "production";
                    return (
                        <section key={dataset}>
                            <h2>{production ? "本番" : "検証"}</h2>
                            <a className="workspace-row" target="_blank" rel="noopener noreferrer"
                                href={production ? "https://hatarakibachi.com" : "https://staging.hatarakibachi.com"}>
                                Webサイト <span aria-hidden="true">↗</span>
                            </a>
                            <a className="workspace-row" target="_blank" rel="noopener noreferrer"
                                href={`https://hatarakibachi.sanity.studio/${dataset}`}>
                                公演・ニュースの編集 <span>Studio ↗</span>
                            </a>
                        </section>
                    );
                })}
            </div>
            <section className="workspace-between">
                <h2>開発</h2>
                <a target="_blank" rel="noopener noreferrer" href="https://github.com/salmonmikan/git_hatarakibachi/issues">GitHub Issues ↗</a>
            </section>
        </div>
    );
}
