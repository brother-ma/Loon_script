const GITHUB_TOKEN = "U7Goc2BtxJ0KW0sDHue2IBNX6c9KCy2HBN9y"; 
const REPO_OWNER = "MaTeng-A"; 
const REPO_NAME = "AI-Hotspot-Assistant"; 
const WORKFLOW_FILE = "clean-crawler.yml"; // ✅ 最终正确的文件名
const BRANCH = "master"; // ✅ 最终正确的分支

const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

const params = {
    url: url,
    header: {
        "Authorization": `Bearer ${GITHUB_TOKEN}`,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "Loon-Auto-CheckIn"
    },
    body: JSON.stringify({
        "ref": BRANCH
    })
};

$httpClient.post(params, function(error, response, data) {
    if (error) {
        $notification.post("签到失败 ❌", "请检查网络或配置", `错误: ${error}`);
    } else {
        const statusCode = response.status;
        if (statusCode === 204) {
            $notification.post("签到成功 ✅", "GitHub Actions 已触发", "状态码: 204");
        } else {
            $notification.post("签到异常 ⚠️", `状态码: ${statusCode}`, data);
        }
    }
    $done();
});
