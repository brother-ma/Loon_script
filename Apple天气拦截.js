// 名称: 苹果天气GPS拦截器 (Loon完整修复版)
// 描述: 拦截苹果天气GPS坐标，过滤北京/上海残留定位，及时放行并保存真实当前位置
// 版本: 15.0
// 适配: Loon / iOS 15.6.1

console.log("🎯 苹果天气GPS拦截器启动");

const TENCENT_TOKEN = "F7NBZ-MC3R3-6AV3J-RR75X-KKDTE-EKFLQ";

// ===== 配置区 =====
// 屏蔽系统删不掉的北京、上海残留城市
const IGNORE_CITIES = [
    { name: "北京(残留)", lat: 39.917, lng: 116.417, radiusKm: 12 },
    { name: "上海(残留)", lat: 31.233, lng: 121.500, radiusKm: 12 }
];

const DEDUPE_SECONDS = 45; // 相同坐标短时间去重，避免连弹通知
const REQUEST_TIMEOUT_MS = 1200; // 地址查询最长等待时间，超时立即放行

const isRequest = typeof $request !== 'undefined';
console.log(`📱 运行模式: ${isRequest ? '拦截请求' : '手动检查'}`);

if (isRequest) {
    handleRequest($request);
} else {
    handleManualCheck();
}

function handleRequest(request) {
    const ctx = { finished: false };

    function finish() {
        if (ctx.finished) return;
        ctx.finished = true;
        $done({});
    }

    const url = (request && request.url) ? request.url : "";
    console.log("📡 拦截到请求:", url.substring(0, 120) + (url.length > 120 ? "..." : ""));

    const isWeatherUrl =
        url.includes('weatherkit.apple.com') ||
        url.includes('weather-data.apple.com');

    if (!isWeatherUrl) {
        finish();
        return;
    }

    const coords = extractWeatherCoordinates(url);
    if (!coords || !isValidCoordinate(coords.lat, coords.lng)) {
        console.log("❌ 未提取到有效坐标，直接放行");
        finish();
        return;
    }

    const lat = parseFloat(coords.lat);
    const lng = parseFloat(coords.lng);
    const currentTime = Date.now();

    // 1. 过滤北京/上海残留定位
    const ignored = checkIgnoredCity(lat, lng);
    if (ignored) {
        console.log(`🚫 忽略残留城市: ${ignored.name} (${lat}, ${lng})，直接放行`);
        finish();
        return;
    }

    // 2. 短时间相同坐标去重
    const last = readLocationData();
    if (last && last.latitude && last.longitude && last.timestamp) {
        const lastLat = parseFloat(last.latitude);
        const lastLng = parseFloat(last.longitude);
        const diffSec = (currentTime - last.timestamp) / 1000;
        const dist = getDistanceKm(lat, lng, lastLat, lastLng);

        if (diffSec < DEDUPE_SECONDS && dist < 0.5) {
            console.log(`⏭️ 重复定位 (${Math.round(diffSec)}秒内, 距离${dist.toFixed(2)}km)，直接放行`);
            finish();
            return;
        }
    }

    console.log(`✅ 捕获有效定位: ${lat}, ${lng}`);

    // 先同步保存坐标，保证和风天气等下游脚本立刻能读到
    saveLocationData(lat, lng, currentTime);

    // 3. 超时兜底：地址接口太慢也不卡死天气刷新
    const timer = setTimeout(function() {
        if (!ctx.finished) {
            console.log("⏱️ 地址解析超时，使用基础信息通知并放行");
            sendTimeoutNotification(lat, lng, "weatherkit_apple", currentTime);
            finish();
        }
    }, REQUEST_TIMEOUT_MS);

    // 4. 异步获取详细地址，完成后发送通知并放行
    getDetailedAddressAndNotify(lat, lng, "weatherkit_apple", currentTime, null, ctx, function() {
        clearTimeout(timer);
        finish();
    });
}

function handleManualCheck() {
    console.log("📊 GPS状态手动检查");

    const data = readLocationData();
    if (data && data.latitude && data.longitude) {
        try {
            const currentTime = Date.now();
            const timeDiff = Math.round((currentTime - data.timestamp) / 60000);
            const ctx = { finished: false };

            getDetailedAddressAndNotify(
                parseFloat(data.latitude),
                parseFloat(data.longitude),
                "weatherkit_apple",
                data.timestamp,
                timeDiff,
                ctx,
                function() {
                    if (!ctx.finished) {
                        ctx.finished = true;
                        $done(); // 手动/Cron 任务必须无参数 $done()
                    }
                }
            );
        } catch (e) {
            console.log("❌ 数据解析失败:", e);
            sendSimpleNotification("❌ GPS状态检查失败", "数据解析错误", e.message);
            $done();
        }
    } else {
        console.log("❌ 无GPS定位数据");
        sendSimpleNotification("📍 GPS定位状态", "等待定位数据", "请打开天气App触发定位");
        $done();
    }
}

function readLocationData() {
    try {
        const raw = $persistentStore.read("gps_location_data");
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function checkIgnoredCity(lat, lng) {
    for (let i = 0; i < IGNORE_CITIES.length; i++) {
        const city = IGNORE_CITIES[i];
        if (getDistanceKm(lat, lng, city.lat, city.lng) <= city.radiusKm) {
            return city;
        }
    }
    return null;
}

function getDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);

    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function extractWeatherCoordinates(url) {
    const weatherPatterns = [
        /weatherkit\.apple\.com\/(?:api\/)?v[123]\/weather\/[^\/]+\/([0-9.-]+)\/([0-9.-]+)/i,
        /weather-data\.apple\.com\/[^?]*\/([0-9.-]+)\/([0-9.-]+)/i,
        /[?&]lat=([0-9.-]+)[^&]*[?&]lng=([0-9.-]+)/i,
        /[?&]latitude=([0-9.-]+)[^&]*[?&]longitude=([0-9.-]+)/i,
        /[?&]location=([0-9.-]+)%2C([0-9.-]+)/i,
        /[?&]coords=([0-9.-]+),([0-9.-]+)/i
    ];

    for (let i = 0; i < weatherPatterns.length; i++) {
        const match = url.match(weatherPatterns[i]);
        if (match && match[1] && match[2]) {
            let lat = parseFloat(match[1]).toFixed(6);
            let lng = parseFloat(match[2]).toFixed(6);

            lat = simplifyCoordinate(lat);
            lng = simplifyCoordinate(lng);

            if (isValidCoordinate(lat, lng)) {
                console.log(`🌤️ 提取坐标: ${lat}, ${lng}`);
                return { lat: lat, lng: lng };
            }
        }
    }

    return null;
}

function simplifyCoordinate(coord) {
    const num = parseFloat(coord);
    if (isNaN(num)) return "";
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
    const locationData = {
        latitude: lat,
        longitude: lng,
        timestamp: timestamp,
        appName: "weatherkit_apple",
        accuracy: "高精度GPS",
        source: "weatherkit"
    };

    $persistentStore.write(JSON.stringify(locationData), "gps_location_data");

    const accurateGpsLocation = {
        latitude: lat,
        longitude: lng,
        timestamp: timestamp,
        source: "weatherkit_apple_full"
    };

    $persistentStore.write(JSON.stringify(accurateGpsLocation), "accurate_gps_location");

    console.log("💾 GPS数据已保存 (gps_location_data / accurate_gps_location)");
}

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

    pois.forEach(function(poi) {
        for (const category in categoryKeywords) {
            const keywords = categoryKeywords[category];
            const poiText = (poi.title + ' ' + (poi.category || '')).toLowerCase();

            if (keywords.some(function(keyword) { return poiText.includes(keyword); })) {
                categorizedPois[category].push({
                    title: poi.title,
                    category: poi.category,
                    distance: poi.distance,
                    address: poi.address,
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
            list.sort(function(a, b) { return a.distance - b.distance; });

            const topThree = list.slice(0, 3);

            console.log(`\n🏷️ ${category}:`);

            topThree.forEach(function(poi, index) {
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
        console.log("原始POI列表:", pois.map(function(p) { return `${p.title}(${p.category})`; }).join(', '));
    }

    console.log("\n========================================\n");
}

function postNotificationIfAllowed(title, subtitle, body) {
    const currentHour = new Date().getHours();
    const isSilentHours = currentHour >= 23 || currentHour < 6;

    if (isSilentHours) {
        console.log(`🌙 静默时段 (${currentHour}:00)，跳过通知发送`);
        console.log(`📋 本应发送的通知内容如下：`);
        console.log(`   标题: ${title}`);
        console.log(`   副标题: ${subtitle}`);
        body.split('\n').forEach(function(line) {
            console.log(`      ${line}`);
        });
    } else {
        $notification.post(title, subtitle, body);
        console.log("📲 已发送通知");
    }
}

function sendTimeoutNotification(lat, lng, source, timestamp) {
    const last = readLocationData() || {};
    const cachedAddress = last.address || "地址解析中（坐标已保存）";

    const updateTime = new Date(timestamp).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).replace(/\//g, '-');

    const title = "📍 GPS定位成功";
    const subtitle = `📍 ${cachedAddress}`;
    const body =
        `⏰ 拦截时间: ${updateTime}\n` +
        `📡 数据来源: ${source}\n` +
        `🌐 坐标精度: 高精度GPS\n` +
        `🌎 经纬度: ${lat}, ${lng}\n\n` +
        `🏠 详细地址: ${cachedAddress}`;

    postNotificationIfAllowed(title, subtitle, body);
}

function getDetailedAddressAndNotify(lat, lng, source, timestamp, timeDiffMinutes, ctx, callback) {
    function doneOnce() {
        if (ctx.finished) return;
        ctx.finished = true;
        if (callback) callback();
    }

    const geocoderUrl = `https://apis.map.qq.com/ws/geocoder/v1/?key=${TENCENT_TOKEN}&location=${lat},${lng}`;
    console.log("🗺️ 获取详细地址信息...");

    $httpClient.get(geocoderUrl, function(error, response, data) {
        // 如果已经被超时兜底放行，则不再重复发通知
        if (ctx.finished) {
            console.log("⚠️ 请求已超时放行，忽略延迟返回的地址结果");
            return;
        }

        let addressText = "地址解析失败";
        let detailedAddress = "";
        let result = null;

        if (!error && response && response.status === 200) {
            try {
                result = JSON.parse(data);

                if (result.status === 0) {
                    const address = result.result.address_component;
                    addressText = `${address.province || ''}${address.city || ''}${address.district || ''}`;
                    detailedAddress = (result.result.formatted_addresses && result.result.formatted_addresses.recommend) ||
                        result.result.address ||
                        addressText;

                    if (address.street) {
                        addressText += address.street;
                        if (address.street_number) addressText += address.street_number;
                    }

                    console.log("✅ 地址解析成功:", addressText);

                    // 仅当当前存储坐标仍与本次一致时才回写地址，防止串台
                    const current = readLocationData();
                    if (current && current.latitude && current.longitude &&
                        Math.abs(parseFloat(current.latitude) - lat) < 0.0001 &&
                        Math.abs(parseFloat(current.longitude) - lng) < 0.0001) {
                        current.address = addressText;
                        current.detailedAddress = detailedAddress;
                        $persistentStore.write(JSON.stringify(current), "gps_location_data");

                        try {
                            const accurate = JSON.parse($persistentStore.read("accurate_gps_location") || "{}");
                            accurate.address = addressText;
                            accurate.detailedAddress = detailedAddress;
                            $persistentStore.write(JSON.stringify(accurate), "accurate_gps_location");
                        } catch (e2) {
                            console.log("⚠️ accurate_gps_location 更新地址失败:", e2);
                        }
                    }

                    if (result.result.pois && result.result.pois.length > 0) {
                        console.log("🛍️ 开始分析周边兴趣点...");
                        logSurroundingRecommendations(result.result.pois, addressText);
                    } else {
                        console.log("📭 周边兴趣点数据为空。");
                    }
                } else {
                    console.log("❌ 腾讯地图API错误:", result.message);
                    addressText = "地址解析错误";
                }
            } catch (e) {
                console.log("❌ 地址数据解析错误:", e);
                addressText = "地址解析异常";
            }
        } else {
            console.log("❌ 网络请求失败:", error || (response && response.status));
            addressText = "网络请求失败";
        }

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
            const addr = result.result.address_component;
            const streetAddr = (addr.street || '') + (addr.street_number || '');
            if (streetAddr && !finalAddressLine.includes(streetAddr)) {
                finalAddressLine += ` (${streetAddr})`;
            }
        }

        body += `🏠 详细地址: ${finalAddressLine}`;

        postNotificationIfAllowed(title, subtitle, body);
        doneOnce();
    });
}

function sendSimpleNotification(title, subtitle, body) {
    $notification.post(title, subtitle, body);
}