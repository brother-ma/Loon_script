// 名称: 苹果天气GPS拦截器 (优化日志分析版)
// 描述: 精准拦截苹果天气GPS坐标，发送简洁通知，在日志中输出周边环境分析报告
// 版本: 14.0 - 去重与稳定性优化版
// 作者: MaTeng-A
// 更新时间: 2025-12-23

console.log("🎯 苹果天气GPS拦截器启动");

const isRequest = typeof $request !== 'undefined';
console.log(`📱 运行模式: ${isRequest ? '拦截请求' : '手动检查'}`);

if (isRequest) {
    handleRequest($request);
} else {
    handleManualCheck();
}

function handleRequest(request) {
    const url = request.url;

    console.log("📡 拦截到请求:", url.substring(0, 100) + (url.length > 100 ? "..." : ""));

    // 只处理天气应用的请求
    if (!url.includes('weatherkit.apple.com')) {
        console.log("🚫 非天气应用请求，跳过处理");
        $done({});
        return;
    }

    console.log("🌤️ 识别为天气应用请求");
    const coords = extractWeatherCoordinates(url);

    if (coords && isValidCoordinate(coords.lat, coords.lng)) {
        const lat = coords.lat;
        const lng = coords.lng;
        const currentTime = Date.now();

        console.log(`✅ 成功提取有效坐标: ${lat}, ${lng}`);

        // 保存GPS数据（只写 store，不再在这里额外请求腾讯地图）
        saveLocationData(lat, lng, currentTime);

        // 统一由这里完成：腾讯逆地理编码 + 回写地址 + 周边日志 + 通知
        console.log("📲 准备处理通知");
        getDetailedAddressAndNotify(lat, lng, "weatherkit_apple", currentTime);

    } else {
        console.log("❌ 未找到有效坐标");
        $done({});
    }
}

function handleManualCheck() {
    console.log("📊 GPS状态手动检查");

    const locationData = $persistentStore.read("gps_location_data");

    if (locationData) {
        try {
            const data = JSON.parse(locationData);
            const currentTime = Date.now();
            const timeDiff = Math.round((currentTime - data.timestamp) / 60000);

            getDetailedAddressAndNotify(
                data.latitude,
                data.longitude,
                data.source || "weatherkit_apple",
                data.timestamp,
                timeDiff
            );

        } catch (e) {
            console.log("❌ 数据解析失败:", e);
            sendSimpleNotification("❌ GPS状态检查失败", "数据解析错误", e.message);
        }
    } else {
        console.log("❌ 无GPS定位数据");
        sendSimpleNotification("📍 GPS定位状态", "等待定位数据", "请打开天气App触发定位");
    }
}

function extractWeatherCoordinates(url) {
    const weatherPatterns = [
        // 原有 weather 路径
        /weatherkit\.apple\.com\/v[12]\/weather\/[^\/]+\/([0-9.-]+)\/([0-9.-]+)/,
        // 新增 availability 路径兜底
        /weatherkit\.apple\.com\/v[12]\/availability\/[^\/]+\/([0-9.-]+)\/([0-9.-]+)/,
        // 任意 weatherkit v1/v2 下连续两段坐标
        /weatherkit\.apple\.com\/v[12]\/[^?]*\/([0-9.-]+)\/([0-9.-]+)/,
        // query 参数形式
        /[?&]lat=([0-9.-]+)[^&]*[?&]lng=([0-9.-]+)/i,
        /[?&]latitude=([0-9.-]+)[^&]*[?&]longitude=([0-9.-]+)/i,
        /[?&]location=([0-9.-]+)%2C([0-9.-]+)/i,
        /[?&]coords=([0-9.-]+),([0-9.-]+)/i
    ];

    for (let pattern of weatherPatterns) {
        const match = url.match(pattern);
        if (match && match[1] && match[2]) {
            let lat = parseFloat(match[1]).toFixed(6);
            let lng = parseFloat(match[2]).toFixed(6);

            lat = simplifyCoordinate(lat);
            lng = simplifyCoordinate(lng);

            if (isValidCoordinate(lat, lng)) {
                console.log(`🌤️ 从天气URL提取坐标: ${lat}, ${lng}`);
                return { lat, lng };
            }
        }
    }

    // 通用 lat/latitude + lng/longitude 组合
    const generalPattern = /[?&](?:lat|latitude)=([0-9.-]+).*?[?&](?:lng|longitude)=([0-9.-]+)/i;
    const generalMatch = url.match(generalPattern);
    if (generalMatch && generalMatch[1] && generalMatch[2]) {
        let lat = parseFloat(generalMatch[1]).toFixed(6);
        let lng = parseFloat(generalMatch[2]).toFixed(6);

        lat = simplifyCoordinate(lat);
        lng = simplifyCoordinate(lng);

        if (isValidCoordinate(lat, lng)) {
            console.log(`🌤️ 从通用模式提取坐标: ${lat}, ${lng}`);
            return { lat, lng };
        }
    }

    // 最后兜底：URL 中直接出现 纬度,经度 连续数字（如 39.9,116.4）
    const pairPattern = /(?:^|[\/,=&?])(-?\d{1,2}\.\d{3,})\s*[,%2C]+\s*(-?\d{1,3}\.\d{3,})(?:$|[\/,=&?])/;
    const pairMatch = url.match(pairPattern);
    if (pairMatch && pairMatch[1] && pairMatch[2]) {
        let lat = parseFloat(pairMatch[1]).toFixed(6);
        let lng = parseFloat(pairMatch[2]).toFixed(6);

        lat = simplifyCoordinate(lat);
        lng = simplifyCoordinate(lng);

        if (isValidCoordinate(lat, lng)) {
            console.log(`🌤️ 从兜底模式提取坐标: ${lat}, ${lng}`);
            return { lat, lng };
        }
    }

    return null;
}

function simplifyCoordinate(coord) {
    let num = parseFloat(coord);
    if (num % 1 === 0) return num.toString();
    return num.toFixed(6).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function isValidCoordinate(lat, lng) {
    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);
    if (isNaN(latNum) || isNaN(lngNum)) return false;
    if (latNum < -90 || latNum > 90) return false;
    if (lngNum < -180 || lngNum > 180) return false;
    return true;
}

function saveLocationData(lat, lng, timestamp) {
    // 原始数据，用于Apple天气拦截脚本自身及手动检查
    const locationData = {
        latitude: lat,
        longitude: lng,
        timestamp: timestamp,
        appName: "weatherkit_apple",
        accuracy: "高精度GPS",
        source: "weatherkit"
    };

    $persistentStore.write(JSON.stringify(locationData), "gps_location_data");
    console.log("💾 GPS数据已保存 (gps_location_data)");

    // 保持给和风天气等脚本使用的格式与键名完全不变
    const accurateGpsLocation = {
        latitude: lat,
        longitude: lng,
        source: "weatherkit_apple_full"
    };

    $persistentStore.write(JSON.stringify(accurateGpsLocation), "accurate_gps_location");
    console.log("💾 GPS数据已保存 (accurate_gps_location)");
}

// === 在日志中输出周边推荐信息 ===
function logSurroundingRecommendations(pois, addressText) {
    if (!pois || pois.length === 0) {
        console.log("📋 周边推荐: 暂无兴趣点数据");
        return;
    }

    console.log("\n========================================");
    console.log(`📋 基于"${addressText}"的周边推荐`);
    console.log("========================================");

    const categoryKeywords = {
        "酒店民宿": ["酒店", "宾馆", "客栈", "民宿", "旅馆", "度假村"],
        "美食": ["餐厅", "饭店", "菜馆", "火锅", "烧烤", "小吃", "快餐", "咖啡", "甜品", "饮品"],
        "休闲玩乐": ["酒吧", "KTV", "影院", "剧院", "网吧", "棋牌", "健身房", "瑜伽", "SPA", "足浴"],
        "商场购物": ["商场", "购物中心", "超市", "便利店", "市场", "百货", "专卖店", "品牌"],
        "景点游玩": ["公园", "景区", "景点", "博物馆", "纪念馆", "展览馆", "古镇", "游乐园", "动物园"]
    };

    const categorizedPois = {};
    for (const category in categoryKeywords) {
        categorizedPois[category] = [];
    }

    pois.forEach(poi => {
        for (const category in categoryKeywords) {
            const keywords = categoryKeywords[category];
            const poiText = (poi.title + ' ' + (poi.category || '')).toLowerCase();
            if (keywords.some(keyword => poiText.includes(keyword))) {
                categorizedPois[category].push({
                    ...poi,
                    distanceDisplay: poi.distance < 1000
                        ? `${poi.distance}米`
                        : `${(poi.distance / 1000).toFixed(1)}公里`
                });
                break;
            }
        }
    });

    let hasAnyRecommendation = false;
    for (const category in categorizedPois) {
        const list = categorizedPois[category];
        if (list.length > 0) {
            hasAnyRecommendation = true;
            list.sort((a, b) => a.distance - b.distance);
            const topThree = list.slice(0, 3);

            console.log(`\n🏷️ ${category}:`);
            topThree.forEach((poi, index) => {
                let simpleCategory = poi.category || '';
                const match = simpleCategory.match(/[^:]+$/);
                if (match) simpleCategory = match[0];

                console.log(`   ${index + 1}. ${poi.title}`);
                console.log(`      📍 距离: ${poi.distanceDisplay} | 类别: ${simpleCategory}`);
                if (poi.address) console.log(`      🏠 地址: ${poi.address}`);
            });
        }
    }

    if (!hasAnyRecommendation) {
        console.log("\n⚠️ 未识别到指定类别的周边推荐。");
        console.log("原始POI列表:", pois.map(p => `${p.title}(${p.category})`).join(', '));
    }
    console.log("\n========================================\n");
}

function getDetailedAddressAndNotify(lat, lng, source, timestamp, timeDiffMinutes = null) {
    const TENCENT_TOKEN = "F7NBZ-MC3R3-6AV3J-RR75X-KKDTE-EKFLQ";

    // 显式请求 POI，并限制在 1 公里内按距离排序，周边推荐更干净
    const geocoderUrl =
        `https://apis.map.qq.com/ws/geocoder/v1/?key=${TENCENT_TOKEN}` +
        `&location=${lat},${lng}` +
        `&get_poi=1&poi_options=radius=1000;policy=1;orderby=_distance`;

    console.log("🗺️ 获取详细地址信息...");

    $httpClient.get(geocoderUrl, function(error, response, data) {
        let addressText = "地址解析中...";
        let detailedAddress = "";
        let result = null;

        try {
            if (!error && response && response.status === 200) {
                result = JSON.parse(data);

                if (result.status === 0) {
                    const address = result.result.address_component || {};

                    addressText = `${address.province || ''}${address.city || ''}${address.district || ''}`;
                    detailedAddress =
                        (result.result.formatted_addresses && result.result.formatted_addresses.recommend) ||
                        result.result.address ||
                        addressText;

                    if (address.street) {
                        addressText += address.street;
                        if (address.street_number) addressText += address.street_number;
                    }

                    console.log("✅ 地址解析成功:", addressText);

                    // 合并原 getAddressAsync 的回写职责，只在这里写一次
                    const locationData = JSON.parse($persistentStore.read("gps_location_data") || "{}");
                    locationData.address = addressText;
                    locationData.detailedAddress = detailedAddress;
                    locationData.fullAddress =
                        (result.result.formatted_addresses && result.result.formatted_addresses.recommend) ||
                        result.result.address ||
                        addressText;
                    $persistentStore.write(JSON.stringify(locationData), "gps_location_data");

                    // 日志输出周边推荐
                    if (result.result.pois && result.result.pois.length > 0) {
                        console.log("🛍️ 开始分析周边兴趣点...");
                        logSurroundingRecommendations(result.result.pois, addressText);
                    } else {
                        console.log("📭 周边兴趣点数据为空。");
                    }

                } else {
                    console.log("❌ 腾讯地图API错误:", result.message);
                    addressText = "地址解析失败";
                }
            } else {
                console.log("❌ 网络请求失败:", error || (response && response.status));
                addressText = "网络请求失败";
            }
        } catch (e) {
            console.log("❌ 地址数据解析错误:", e);
            addressText = "地址解析异常";
        }

        // 格式化时间（精确到分钟）
        const updateTime = new Date(timestamp).toLocaleString('zh-CN', {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).replace(/\//g, '-');

        const title = "📍 GPS定位成功";
        const subtitle = `📍 ${addressText}`;

        let body = "";
        if (timeDiffMinutes !== null && timeDiffMinutes > 0) {
            body += `⏰ 更新时间: ${timeDiffMinutes}分钟前\n`;
        } else {
            body += `⏰ 拦截时间: ${updateTime}\n`;
        }

        body += `📡 数据来源: ${source}\n`;
        body += `🌐 坐标精度: 高精度GPS\n`;
        body += `🌎 经纬度: ${lat}, ${lng}\n\n`;

        let finalAddressLine = detailedAddress || addressText;
        if (result && result.status === 0) {
            const addr = result.result.address_component || {};
            const streetAddr = (addr.street || '') + (addr.street_number || '');
            if (streetAddr && !finalAddressLine.includes(streetAddr)) {
                finalAddressLine += ` (${streetAddr})`;
            }
        }

        body += `🏠 详细地址: ${finalAddressLine}`;

        // 静默时段保持原逻辑：23:00 - 06:00 只写日志不弹通知
        const currentHour = new Date().getHours();
        const isSilentHours = currentHour >= 23 || currentHour < 6;

        if (isSilentHours) {
            console.log(`🌙 静默时段 (${currentHour}:00)，跳过通知发送`);
            console.log(`📋 本应发送的通知内容如下：`);
            console.log(`   标题: ${title}`);
            console.log(`   副标题: ${subtitle}`);
            console.log(`   正文:`);
            body.split('\n').forEach(line => {
                console.log(`      ${line}`);
            });
        } else {
            $notification.post(title, subtitle, body);
            console.log("📲 已发送通知");
        }

        // 统一收口，确保任何分支都会结束脚本
        $done({});
    });
}

function sendSimpleNotification(title, subtitle, body) {
    $notification.post(title, subtitle, body);
    $done();
}