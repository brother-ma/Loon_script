// 名称: 苹果天气GPS拦截器 (Loon稳定版)
// 描述: 拦截苹果天气GPS，过滤北京/上海残留定位，不阻塞天气刷新
// 版本: 16.0
// 适配: Loon / iOS 15.6.1

console.log("🎯 苹果天气GPS拦截器启动");

const TENCENT_TOKEN = "F7NBZ-MC3R3-6AV3J-RR75X-KKDTE-EKFLQ";

// ===== 配置区 =====
// 屏蔽 iOS 15.6.1 删不掉的北京、上海残留城市
const IGNORE_CITIES = [
    { name: "北京(残留)", lat: 39.917, lng: 116.417, radiusKm: 12 },
    { name: "上海(残留)", lat: 31.233, lng: 121.500, radiusKm: 12 }
];

const DEDUPE_SECONDS = 45; // 相同坐标短时间去重

const isRequest = typeof $request !== 'undefined';
console.log(`📱 运行模式: ${isRequest ? '拦截请求' : '手动检查'}`);

if (isRequest) {
    handleRequest($request);
} else {
    handleManualCheck();
}

function handleRequest(request) {
    let released = false;

    function release() {
        if (released) return;
        released = true;
        $done({});
    }

    try {
        const url = (request && request.url) ? request.url : "";
        console.log("📡 拦截到请求:", url.substring(0, 120) + (url.length > 120 ? "..." : ""));

        const isWeatherUrl =
            url.includes('weatherkit.apple.com') ||
            url.includes('weather-data.apple.com');

        if (!isWeatherUrl) {
            release();
            return;
        }

        const coords = extractWeatherCoordinates(url);
        if (!coords || !isValidCoordinate(coords.lat, coords.lng)) {
            console.log("❌ 未提取到有效坐标，直接放行");
            release();
            return;
        }

        const lat = parseFloat(coords.lat);
        const lng = parseFloat(coords.lng);
        const currentTime = Date.now();

        // 1. 过滤北京/上海残留定位
        const ignored = checkIgnoredCity(lat, lng);
        if (ignored) {
            console.log(`🚫 忽略残留城市: ${ignored.name} (${lat}, ${lng})`);
            release();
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
                console.log(`⏭️ 重复定位 (${Math.round(diffSec)}秒内)，直接放行`);
                release();
                return;
            }
        }

        console.log(`✅ 捕获有效定位: ${lat}, ${lng}`);

        // 先同步保存坐标，保证和风天气脚本立刻可读
        saveLocationData(lat, lng, currentTime);

        // 3. 异步查地址并通知，无论成功失败最终都放行
        getDetailedAddressAndNotify(
            lat,
            lng,
            "weatherkit_apple",
            currentTime,
            null,
            function() {
                release();
            }
        );
    } catch (e) {
        console.log("❌ 脚本异常，强制放行:", e);
        release();
    }
}

function handleManualCheck() {
    let finished = false;
    function finishManual() {
        if (finished) return;
        finished = true;
        $done(); // CRON/手动模式必须无参数 $done()
    }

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
                timeDiff,
                finishManual
            );
        } catch (e) {
            console.log("❌ 数据解析失败:", e);
            sendSimpleNotification("❌ GPS状态检查失败", "数据解析错误", e.message);
            finishManual();
        }
    } else {
        console.log("❌ 无GPS定位数据");
        sendSimpleNotification("📍 GPS定位状态", "等待定位数据", "请打开天气App触发定位");
        finishManual();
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
        source: "weatherkit_apple_full"
    };

    $persistentStore.write(JSON.stringify(accurateGpsLocation), "accurate_gps_location");

    console.log("💾 GPS数据已保存");
}

function postNotificationIfAllowed(title, subtitle, body) {
    const currentHour = new Date().getHours();
    const isSilentHours = currentHour >= 23 || currentHour < 6;

    if (isSilentHours) {
        console.log(`🌙 静默时段 (${currentHour}:00)，跳过通知发送`);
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

function getDetailedAddressAndNotify(lat, lng, source, timestamp, timeDiffMinutes, onComplete) {
    const geocoderUrl = `https://apis.map.qq.com/ws/geocoder/v1/?key=${TENCENT_TOKEN}&location=${lat},${lng}`;
    console.log("🗺️ 获取详细地址信息...");

    try {
        $httpClient.get(geocoderUrl, function(error, response, data) {
            try {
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

                            // 仅当存储坐标仍是本次坐标时回写地址，防止覆盖
                            const current = readLocationData();
                            if (current && current.latitude && current.longitude &&
                                Math.abs(parseFloat(current.latitude) - lat) < 0.0001 &&
                                Math.abs(parseFloat(current.longitude) - lng) < 0.0001) {
                                current.address = addressText;
                                current.detailedAddress = detailedAddress;
                                $persistentStore.write(JSON.stringify(current), "gps_location_data");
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

            } catch (e) {
                console.log("❌ 通知处理异常:", e);
            } finally {
                // 无论如何都要放行天气请求
                if (typeof onComplete === 'function') {
                    onComplete();
                }
            }
        });
    } catch (e) {
        console.log("❌ 调用腾讯地图接口异常:", e);
        if (typeof onComplete === 'function') {
            onComplete();
        }
    }
}

function sendSimpleNotification(title, subtitle, body) {
    $notification.post(title, subtitle, body);
}