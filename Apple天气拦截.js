// 名称: 苹果天气GPS拦截器 (精准去重版 - 屏蔽残留城市)
// 描述: 拦截苹果天气GPS坐标，过滤北京/上海残留定位，及时放行请求并保存真实当前位置
// 版本: 14.0
// 适配: iOS 15.6.1 多城市并发请求

console.log("🎯 苹果天气GPS拦截器启动");

const TENCENT_TOKEN = "F7NBZ-MC3R3-6AV3J-RR75X-KKDTE-EKFLQ";

// ===== 配置区：要屏蔽的“删不掉/误请求”的坐标 =====
// 你日志里的残留：北京甘雨胡同、上海浦东富城路
// radiusKm 是容差半径。如果你真的去北京/上海，可以把对应项删掉或把半径改小
const IGNORE_CITIES = [
    { name: "北京(残留)", lat: 39.917, lng: 116.417, radiusKm: 8 },
    { name: "上海(残留)", lat: 31.233, lng: 121.500, radiusKm: 8 }
];

const DEDUPE_SECONDS = 45; // 相同坐标短时间内不重复通知/请求地址

const isRequest = typeof $request !== 'undefined';
console.log(`📱 运行模式: ${isRequest ? '拦截请求' : '手动检查'}`);

if (isRequest) {
    handleRequest($request);
} else {
    handleManualCheck();
}

function handleRequest(request) {
    const url = request.url || "";

    console.log("📡 拦截到请求:", url.substring(0, 120) + (url.length > 120 ? "..." : ""));

    const isWeatherUrl =
        url.includes('weatherkit.apple.com') ||
        url.includes('weather-data.apple.com');

    if (!isWeatherUrl) {
        $done({});
        return;
    }

    console.log("🌤️ 识别为天气应用请求");

    const coords = extractWeatherCoordinates(url);

    // 关键修改：无论是否提取到坐标，先立即放行，避免阻塞天气刷新
    $done({});

    if (!coords || !isValidCoordinate(coords.lat, coords.lng)) {
        console.log("❌ 未找到有效坐标，已放行");
        return;
    }

    const lat = parseFloat(coords.lat);
    const lng = parseFloat(coords.lng);
    const currentTime = Date.now();

    // 1. 过滤北京/上海残留定位
    const ignored = checkIgnoredCity(lat, lng);
    if (ignored) {
        console.log(`🚫 忽略残留城市请求: ${ignored.name} (${lat}, ${lng})`);
        return;
    }

    // 2. 同坐标短时间去重
    const last = readLocationData();
    if (last && last.latitude && last.longitude && last.timestamp) {
        const lastLat = parseFloat(last.latitude);
        const lastLng = parseFloat(last.longitude);
        const timeDiffSec = (currentTime - last.timestamp) / 1000;
        const dist = getDistanceKm(lat, lng, lastLat, lastLng);

        if (timeDiffSec < DEDUPE_SECONDS && dist < 0.5) {
            console.log(`⏭️ 重复定位，${Math.round(timeDiffSec)}秒内已处理过，跳过`);
            return;
        }
    }

    console.log(`✅ 有效坐标: ${lat}, ${lng}`);

    // 保存有效 GPS 数据
    saveLocationData(lat, lng, currentTime);

    // 异步获取地址并通知
    getDetailedAddressAndNotify(lat, lng, "weatherkit_apple", currentTime, null);
}

function handleManualCheck() {
    console.log("📊 GPS状态手动检查");

    const data = readLocationData();

    if (data && data.latitude && data.longitude) {
        try {
            const currentTime = Date.now();
            const timeDiff = Math.round((currentTime - data.timestamp) / 60000);

            getDetailedAddressAndNotify(
                parseFloat(data.latitude),
                parseFloat(data.longitude),
                "weatherkit_apple",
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

function readLocationData() {
    try {
        const raw = $persistentStore.read("gps_location_data");
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function checkIgnoredCity(lat, lng) {
    for (const city of IGNORE_CITIES) {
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
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) ** 2;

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

    for (let pattern of weatherPatterns) {
        const match = url.match(pattern);
        if (match && match[1] && match[2]) {
            let lat = parseFloat(match[1]).toFixed(6);
            let lng = parseFloat(match[2]).toFixed(6);

            lat = simplifyCoordinate(lat);
            lng = simplifyCoordinate(lng);

            if (isValidCoordinate(lat, lng)) {
                console.log(`🌤️ 提取坐标: ${lat}, ${lng}`);
                return { lat, lng };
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
    const geocoderUrl = `https://apis.map.qq.com/ws/geocoder/v1/?key=${TENCENT_TOKEN}&location=${lat},${lng}`;

    console.log("🗺️ 获取详细地址信息...");

    $httpClient.get(geocoderUrl, function(error, response, data) {
        // 防止旧回调覆盖新坐标
        const current = readLocationData();
        if (current && current.latitude && current.longitude) {
            const curLat = parseFloat(current.latitude);
            const curLng = parseFloat(current.longitude);

            if (Math.abs(curLat - lat) > 0.000001 || Math.abs(curLng - lng) > 0.000001) {
                console.log("⚠️ 回调返回时坐标已更新，放弃写入旧地址");
                return;
            }
        }

        let addressText = "地址解析中...";
        let detailedAddress = "";
        let result = null;

        if (!error && response.status === 200) {
            try {
                result = JSON.parse(data);

                if (result.status === 0) {
                    const address = result.result.address_component;
                    addressText = `${address.province || ''}${address.city || ''}${address.district || ''}`;
                    detailedAddress = result.result.formatted_addresses?.recommend || result.result.address || addressText;

                    if (address.street) {
                        addressText += address.street;
                        if (address.street_number) addressText += address.street_number;
                    }

                    console.log("✅ 地址解析成功:", addressText);

                    const locationData = readLocationData() || {};
                    locationData.address = addressText;
                    locationData.detailedAddress = detailedAddress;
                    $persistentStore.write(JSON.stringify(locationData), "gps_location_data");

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
            } catch (e) {
                console.log("❌ 地址数据解析错误:", e);
                addressText = "地址解析异常";
            }
        } else {
            console.log("❌ 网络请求失败:", error || response.status);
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
    });
}

function sendSimpleNotification(title, subtitle, body) {
    $notification.post(title, subtitle, body);
}