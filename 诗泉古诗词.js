// 诗泉随机诗词 - Loon 版
// 功能：获取一首古典诗词（含标题、作者、全文），通过通知推送

function getPoem() {
    console.log("📜 正在获取诗词...");
    const url = "https://poetry.palemoky.com/api/poems/random";
    
    $httpClient.get(url, function(error, response, data) {
        if (error) {
            console.log("❌ 请求失败: " + error);
            $notification.post("诗泉错误", "获取诗词失败", "请检查网络连接");
            return;
        }
        
        try {
            const json = JSON.parse(data);
            const poemData = json.data;
            if (!poemData) {
                throw new Error("返回数据格式异常");
            }
            
            // 提取关键信息
            const title = poemData.title || "无题";
            const author = poemData.author?.name || "佚名";
            const dynasty = poemData.dynasty?.name || "";
            const contentArray = poemData.content || [];
            // 将诗句数组合并为多行（保留原句换行）
            const contentStr = contentArray.join("\n");
            
            // 构建通知
            const subtitle = `《${title}》——${author}${dynasty ? "（" + dynasty + "）" : ""}`;
            const body = contentStr;
            
            console.log("✅ 获取成功: " + subtitle);
            // 发送通知（Loon 的 $notification.post 支持三个参数：标题、副标题、内容）
            $notification.post("📖 每日一诗", subtitle, body);
            
        } catch (e) {
            console.log("❌ 解析失败: " + e.message);
            $notification.post("诗泉错误", "数据解析失败", e.message);
        }
    });
}

// 执行
getPoem();
