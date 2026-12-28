// 名称: 精简天气预报 - 和风天气三通知正式版
// 描述: 实时天气+3小时预报、预警详细描述+诗词、晚间三日预报+详细生活指数分三条通知显示
// 版本: 7.7.3 - 正式版（书本图标移至标题并左对齐诗句）
// 更新时间: 2025-12-28

// === API 配置 ===
const HEFENG_API_KEY = "c67667bda2ec440d9cacddc892f281d5";
const TENCENT_TOKEN = "F7NBZ-MC3R3-6AV3J-RR75X-KKDTE-EKFLQ";

// === 主函数 ===
function main() {
    console.log("🌤️ 开始获取天气信息...");

    const isLastRun = isLastRunTime();
    console.log(`🕒 当前时间: ${getCurrentTime()}`);
    console.log(`📅 最后运行时段(22:17及之后): ${isLastRun}`);

    // 只使用GPS定位 - 保持读取天气拦截脚本生成的键名
    const gpsData = $persistentStore.read("accurate_gps_location");

    if (gpsData) {
        try {
            const location = JSON.parse(gpsData);

            if (typeof location.latitude === "undefined" || typeof location.longitude === "undefined") {
                throw new Error("缺少 latitude/longitude 字段");
            }

            console.log("✅ 使用高精度GPS定位");
            console.log(`📍 GPS坐标: ${location.latitude}, ${location.longitude}`);

            getAddressFromGPSCoordinates(location.latitude, location.longitude)
                .then(address => {
                    getHefengWeather(
                        location.latitude,
                        location.longitude,
                        address.province,
                        address.city,
                        address.district,
                        isLastRun
                    );
                })
                .catch(error => {
                    console.log("❌ 地址获取失败，使用坐标直接获取天气:", error);
                    getHefengWeather(location.latitude, location.longitude, "", "", "", isLastRun);
                });
            return;
        } catch (e) {
            console.log("❌ GPS定位数据解析失败:", e);
            handleError("GPS定位失败", "GPS数据格式错误，请确保GPS拦截脚本正常运行");
        }
    } else {
        console.log("❌ 未找到GPS定位数据");
        handleError("定位失败", "未找到GPS定位数据，请确保GPS拦截脚本已启用并运行");
    }
}

// === 根据GPS坐标获取地址信息 ===
function getAddressFromGPSCoordinates(lat, lng) {
    return new Promise((resolve, reject) => {
        const geocoderUrl = `https://apis.map.qq.com/ws/geocoder/v1/?key=${TENCENT_TOKEN}&location=${lat},${lng}`;

        $httpClient.get(geocoderUrl, function(error, response, data) {
            if (error) {
                reject(error);
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.status === 0) {
                    const address = result.result.address_component || {};
                    resolve({
                        province: address.province || "",
                        city: address.city || "",
                        district: address.district || "",
                        street: address.street || ""
                    });
                } else {
                    reject(new Error("逆地理编码失败"));
                }
            } catch (e) {
                reject(e);
            }
        });
    });
}

// === 获取和风天气数据 + 诗词 ===
function getHefengWeather(lat, lng, province, city, district, isLastRun) {
    console.log("⏳ 获取和风天气与诗词数据...");

    const location = `${lng},${lat}`;
    const showAllNotifications = isLastRun;

    Promise.all([
        getNowWeather(location),
        getHourlyWeather(location),
        getDailyWeather(location),
        getAirQuality(location),
        getWeatherWarning(lat, lng),
        getRandomPoem(),
        showAllNotifications ? getAllLivingIndices(location) : Promise.resolve([])
    ]).then(([nowData, hourlyData, dailyData, airData, warningData, poemData, indicesData]) => {
        console.log("✅ 天气与诗词数据获取完成");
        console.log(`📅 获取到 ${dailyData.length} 天预报数据`);

        const tomorrowDate = dailyData.length > 1 && dailyData[1].fxDate
            ? dailyData[1].fxDate
            : new Date(Date.now() + 86400000).toISOString().slice(0, 10);

        // 【第一条通知】实时天气 + 未来3小时预报
        processTodayWeather(
            nowData,
            hourlyData,
            dailyData,
            airData,
            province,
            city,
            district
        );

        // 隔 1 秒后发送【第二条通知】预警与详细描述 + 古诗
        setTimeout(() => {
            processWarningAndPoem(warningData, poemData);

            if (!showAllNotifications) {
                $done();
                return;
            }

            // 再隔 1 秒后发送【第三条通知】未来三天天气预报 + 核心生活指数详细描述
            setTimeout(() => {
                processThreeDayWeather(dailyData, indicesData);

                console.log("📊 开始记录全部生活指数...");
                if (Array.isArray(indicesData) && indicesData.length > 0) {
                    logLivingIndices(indicesData, tomorrowDate, province, city, district);
                } else {
                    logDefaultLivingIndices(province, city, district, tomorrowDate);
                }

                $done();
            }, 1000);

        }, 1000);

    }).catch(error => {
        handleError("天气获取失败", error.message || error);
    });
}

// === 获取实时天气 ===
function getNowWeather(location) {
    return new Promise((resolve, reject) => {
        const url = `https://devapi.qweather.com/v7/weather/now?key=${HEFENG_API_KEY}&location=${location}`;

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                reject(error);
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.code === "200") {
                    resolve(result.now);
                } else {
                    reject(new Error(result.message));
                }
            } catch (e) {
                reject(e);
            }
        });
    });
}

// === 获取逐小时预报 ===
function getHourlyWeather(location) {
    return new Promise((resolve, reject) => {
        const url = `https://devapi.qweather.com/v7/weather/24h?key=${HEFENG_API_KEY}&location=${location}`;

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                reject(error);
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.code === "200") {
                    resolve(result.hourly.slice(0, 3));
                } else {
                    reject(new Error(result.message));
                }
            } catch (e) {
                reject(e);
            }
        });
    });
}

// === 获取每日预报 ===
function getDailyWeather(location) {
    return new Promise((resolve, reject) => {
        const url = `https://devapi.qweather.com/v7/weather/7d?key=${HEFENG_API_KEY}&location=${location}`;

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                reject(error);
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.code === "200") {
                    console.log(`📊 7天预报数据: ${result.daily.length} 天`);
                    resolve(result.daily);
                } else {
                    reject(new Error(result.message));
                }
            } catch (e) {
                reject(e);
            }
        });
    });
}

// === 获取空气质量 ===
function getAirQuality(location) {
    return new Promise((resolve) => {
        const url = `https://devapi.qweather.com/v7/air/now?key=${HEFENG_API_KEY}&location=${location}`;

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                resolve({ aqi: "未知", category: "未知", pm2p5: "未知" });
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.code === "200") {
                    resolve(result.now);
                } else {
                    resolve({ aqi: "未知", category: "未知", pm2p5: "未知" });
                }
            } catch (e) {
                resolve({ aqi: "未知", category: "未知", pm2p5: "未知" });
            }
        });
    });
}

// === 获取天气预警（新版 /weatheralert/v1/current + 旧版 /v7/warning/now 兜底） ===
function getWeatherWarning(lat, lng) {
    return new Promise((resolve) => {
        const latStr = parseFloat(lat).toFixed(2);
        const lngStr = parseFloat(lng).toFixed(2);
        const newUrl = `https://devapi.qweather.com/weatheralert/v1/current/${latStr}/${lngStr}?key=${HEFENG_API_KEY}&localTime=true&lang=zh`;

        $httpClient.get(newUrl, function(error, response, data) {
            if (!error && response && response.status === 200) {
                try {
                    const result = JSON.parse(data);
                    if (result && Array.isArray(result.alerts)) {
                        if (result.metadata && result.metadata.zeroResult === true) {
                            resolve({ source: "v1", alerts: [] });
                            return;
                        }
                        resolve({ source: "v1", alerts: result.alerts });
                        return;
                    }
                } catch (e) {
                    console.log("❌ 新版预警解析失败，尝试旧版接口:", e);
                }
            } else {
                console.log("⚠️ 新版预警接口请求失败，尝试旧版接口");
            }

            // 旧版兜底
            const oldUrl = `https://devapi.qweather.com/v7/warning/now?key=${HEFENG_API_KEY}&location=${lng},${lat}`;
            $httpClient.get(oldUrl, function(oldErr, oldResp, oldData) {
                if (oldErr || !oldResp || oldResp.status !== 200) {
                    resolve({ source: "legacy", alerts: [] });
                    return;
                }

                try {
                    const oldResult = JSON.parse(oldData);
                    if (oldResult.code === "200" && Array.isArray(oldResult.warning)) {
                        const alerts = oldResult.warning.map(w => ({
                            eventType: { name: w.typeName || w.title || "气象预警" },
                            color: { code: (w.level || "").replace("预警", "") },
                            headline: w.title || `${w.typeName || ""}${w.level || ""}预警`,
                            description: w.text || "",
                            instruction: ""
                        }));
                        resolve({ source: "legacy", alerts });
                    } else {
                        resolve({ source: "legacy", alerts: [] });
                    }
                } catch (e) {
                    resolve({ source: "legacy", alerts: [] });
                }
            });
        });
    });
}

// === 获取随机古诗（诗泉接口） ===
function getRandomPoem() {
    return new Promise((resolve) => {
        console.log("📜 正在获取随机诗词...");
        const url = "https://poetry.palemoky.com/api/poems/random";

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                console.log("❌ 诗词请求失败:", error);
                resolve(null);
                return;
            }

            try {
                const json = JSON.parse(data);
                const poemData = json.data;
                if (!poemData) {
                    resolve(null);
                    return;
                }

                const title = poemData.title || "无题";
                const author = (poemData.author && poemData.author.name) || "佚名";
                const dynasty = (poemData.dynasty && poemData.dynasty.name) || "";
                const contentArray = poemData.content || [];
                const contentStr = contentArray.join("\n");

                console.log(`✅ 诗词获取成功: 《${title}》`);
                resolve({
                    title,
                    author,
                    dynasty,
                    contentStr
                });
            } catch (e) {
                console.log("❌ 诗词解析失败:", e);
                resolve(null);
            }
        });
    });
}

// === 获取全部生活指数 ===
function getAllLivingIndices(location) {
    return new Promise((resolve) => {
        console.log("📊 开始获取全部生活指数数据...");
        const url = `https://devapi.qweather.com/v7/indices/1d?key=${HEFENG_API_KEY}&location=${location}&type=0`;

        $httpClient.get(url, function(error, response, data) {
            if (error) {
                console.log("❌ 生活指数获取失败:", error);
                resolve([]);
                return;
            }

            try {
                const result = JSON.parse(data);
                if (result.code === "200" && Array.isArray(result.daily)) {
                    console.log(`✅ 成功获取到 ${result.daily.length} 个生活指数`);
                    resolve(result.daily);
                } else {
                    console.log("❌ 生活指数API返回错误:", result.message);
                    resolve([]);
                }
            } catch (e) {
                console.log("❌ 生活指数数据解析失败:", e);
                resolve([]);
            }
        });
    });
}

// === 第一条通知：实时天气 + 未来三小时天气预报 ===
function processTodayWeather(nowData, hourlyData, dailyData, airData, province, city, district) {
    try {
        const currentTemp = Math.round(parseFloat(nowData.temp));
        const feelsLike = Math.round(parseFloat(nowData.feelsLike));
        const humidity = nowData.humidity;
        const pressure = Math.round(parseFloat(nowData.pressure));
        const visibility = nowData.vis;
        const windSpeed = nowData.windSpeed;
        const windDir = nowData.windDir;
        const windScale = nowData.windScale;
        const weatherText = nowData.text;
        const cloud = nowData.cloud !== undefined && nowData.cloud !== null ? nowData.cloud : "未知";
        const iconCode = nowData.icon;

        const todayForecast = dailyData[0] || {};
        const minTemp = Math.round(parseFloat(todayForecast.tempMin));
        const maxTemp = Math.round(parseFloat(todayForecast.tempMax));

        const aqi = airData.aqi;
        const airCategory = airData.category;
        const pm25 = airData.pm2p5;

        const gpsData = $persistentStore.read("accurate_gps_location");
        let locationSource = "📍";
        if (gpsData) {
            try {
                const location = JSON.parse(gpsData);
                if (location.source === "weatherkit_apple_full") {
                    locationSource = "📍📡";
                }
            } catch (e) {
                // 忽略
            }
        }

        const weatherEmoji = getWeatherEmoji(weatherText);
        const title = "🌤️ 天气预报";
        const subtitle = `${locationSource}${province}${city}${district}（${minTemp}℃~${maxTemp}℃）`;

        let body = "";

        // 1. 实时温度（含当前天气）
        body += `🌡️ 实时温度: ${currentTemp}℃ | ${weatherEmoji}${weatherText}\n`;

        // 2. 体感温度
        body += `🤒 体感温度: ${feelsLike}℃\n`;

        // 3. 风力风向
        body += `💨 风力风向: ${windDir} ${windScale}级 (${windSpeed}km/h)\n`;

        // 4. 相对湿度
        body += `💧 相对湿度: ${humidity}%\n`;

        // 5. 大气压强
        body += `📊 大气压强: ${pressure}hPa\n`;

        // 6. 空气质量
        body += `🌫️ 空气质量: ${airCategory} (AQI:${aqi})  PM2.5: ${pm25}\n`;

        // 7. 日出日落
        const sunrise = formatTimeHM(todayForecast.sunrise);
        const sunset = formatTimeHM(todayForecast.sunset);
        body += `🌅 日出: ${sunrise || "--:--"} | 🌇 日落: ${sunset || "--:--"}\n`;

        // 8. 能见度
        body += `👁️ 能见度: ${visibility}km\n`;

        // 9. 云量（有降水则紧跟在后面）
        const precipVal = nowData.precip && parseFloat(nowData.precip) > 0 ? nowData.precip : null;
        let cloudLine = `☁️ 云量: ${cloud}%`;
        if (precipVal) {
            cloudLine += ` | 🌧️ 降水:${precipVal}mm`;
        }
        body += cloudLine + "\n";

        // 与云量隔开一个空行
        body += "\n";

        // 10. 未来三小时天气预报放在第一条通知最下方
        body += "⏰ 未来三小时天气预报:\n";
        if (Array.isArray(hourlyData) && hourlyData.length > 0) {
            hourlyData.forEach((hour) => {
                const hourDate = new Date(hour.fxTime);
                const startHour = hourDate.getHours();
                const endHour = (startHour + 1) % 24;

                const startTime = `${startHour}:00`;
                const endTime = `${endHour}:00`;

                const hourTemp = Math.round(parseFloat(hour.temp));
                const hourWeather = hour.text;
                const hourEmoji = getWeatherEmoji(hourWeather);

                body += `${startTime}~${endTime} ${hourEmoji}${hourWeather} ${hourTemp}℃\n`;
            });
        }

        body = body.replace(/\n+$/, "");

        const iconUrl = getHeWeatherIcon(iconCode);

        logNotificationContent("第一条：实时天气与3小时预报通知", title, subtitle, body);

        $notification.post(title, subtitle, body, {
            "icon": iconUrl
        });
        console.log("📲 已发送第一条通知（实时天气+3小时预报）");

    } catch (e) {
        handleError("天气数据处理失败", e.message);
    }
}

// === 第二条通知：天气预警与详细描述 + 古诗（标题带书本图标，正文左对齐） ===
function processWarningAndPoem(warningData, poemData) {
    try {
        const title = "📖 诗泉";

        const blocks = [];

        // 有有效预警时显示预警标题与完整描述
        const warningDetail = formatWarningDetail(warningData);
        if (warningDetail) {
            let warningBlock = `⚠️ 预警: ${warningDetail.title}`;
            if (warningDetail.fullDesc) {
                warningBlock += `\n📝 ${warningDetail.fullDesc}`;
            }
            blocks.push(warningBlock);

            // 完整信息写入日志
            console.log("\n⚠️ 完整天气预警信息：");
            console.log(`   标题: ${warningDetail.title}`);
            if (warningDetail.fullDesc) console.log(`   描述: ${warningDetail.fullDesc}`);
            if (warningDetail.instruction) console.log(`   指南: ${warningDetail.instruction}`);
        }

        // 诗词部分（去掉开头的书本emoji，标题和诗句左对齐）
        if (poemData) {
            const dynastyStr = poemData.dynasty ? `（${poemData.dynasty}）` : "";
            blocks.push(`《${poemData.title}》——${poemData.author}${dynastyStr}\n${poemData.contentStr}`);
        } else {
            blocks.push("诗词获取失败");
        }

        const body = blocks.join("\n\n");

        logNotificationContent("第二条：预警与诗词通知", title, "", body);

        $notification.post(title, "", body);
        console.log("📲 已发送第二条通知（预警+诗词）");

    } catch (e) {
        handleError("预警与诗词处理失败", e.message);
    }
}

// === 第三条通知：未来三天天气预报 + 核心生活指数详细描述 ===
function processThreeDayWeather(dailyData, indicesData) {
    try {
        const coreIndexDetail = formatCoreIndicesDetail(indicesData);

        if (!dailyData || dailyData.length < 2) {
            throw new Error(`天气数据不足，无法获取未来三天预报。只有 ${dailyData ? dailyData.length : 0} 天数据`);
        }

        const availableCount = Math.min(3, dailyData.length - 1);
        const futureDays = [];

        for (let i = 1; i <= availableCount; i++) {
            const day = dailyData[i];
            const dayDate = new Date(day.fxDate);
            const dayMonth = dayDate.getMonth() + 1;
            const dayDay = dayDate.getDate();
            const dayWeekday = getWeekday(dayDate.getDay());

            futureDays.push({
                date: `${dayMonth}月${dayDay}日`,
                weekday: dayWeekday,
                weatherDay: day.textDay,
                weatherNight: day.textNight,
                minTemp: Math.round(parseFloat(day.tempMin)),
                maxTemp: Math.round(parseFloat(day.tempMax)),
                iconDay: day.iconDay
            });
        }

        const tomorrowIconUrl = getHeWeatherIcon(futureDays[0].iconDay);
        const title = "📅 未来三天天气预报";

        let body = "";

        for (let i = 0; i < futureDays.length; i++) {
            const day = futureDays[i];
            const dayEmojiDay = getWeatherEmoji(day.weatherDay);
            const dayEmojiNight = getWeatherEmoji(day.weatherNight);

            body += `${day.date}（${day.weekday}）${dayEmojiDay}${day.weatherDay} / ${dayEmojiNight}${day.weatherNight}  ${day.minTemp}℃~${day.maxTemp}℃\n`;
        }

        if (availableCount < 3) {
            body += `⚠️ 只获取到 ${availableCount} 天预报数据\n`;
        }

        if (coreIndexDetail) {
            body += `\n────────────\n${coreIndexDetail}`;
        }

        body = body.replace(/\n+$/, "");

        logNotificationContent("第三条：未来三天天气预报通知", title, "", body);

        $notification.post(title, "", body, {
            "icon": tomorrowIconUrl
        });
        console.log("📲 已发送第三条通知（未来三天天气预报）");

    } catch (e) {
        handleError("明日天气数据处理失败", e.message);
    }
}

// === 日志输出通知内容 ===
function logNotificationContent(label, title, subtitle, body) {
    console.log(`\n📣 [${label}]`);
    if (title) {
        console.log(`标题: ${title}`);
    }
    if (subtitle) {
        console.log(`副标题: ${subtitle}`);
    }
    console.log("正文:");
    body.split("\n").forEach(line => {
        console.log(`   ${line}`);
    });
    console.log("");
}

// === 在日志中记录生活指数 ===
function logLivingIndices(indices, targetDate, province, city, district) {
    try {
        const indexTypeMap = {
            "1": { name: "运动指数", emoji: "🏃" },
            "2": { name: "洗车指数", emoji: "🚗" },
            "3": { name: "穿衣指数", emoji: "👕" },
            "4": { name: "钓鱼指数", emoji: "🎣" },
            "5": { name: "紫外线指数", emoji: "☀️" },
            "6": { name: "旅游指数", emoji: "✈️" },
            "7": { name: "过敏指数", emoji: "🤧" },
            "8": { name: "舒适度指数", emoji: "😌" },
            "9": { name: "感冒指数", emoji: "🤒" },
            "10": { name: "空气污染扩散条件指数", emoji: "🏭" },
            "11": { name: "空调开启指数", emoji: "❄️" },
            "12": { name: "太阳镜指数", emoji: "🕶️" },
            "13": { name: "化妆指数", emoji: "💄" },
            "14": { name: "晾晒指数", emoji: "👕" },
            "15": { name: "交通指数", emoji: "🚦" },
            "16": { name: "防晒指数", emoji: "🧴" }
        };

        const sortedIndices = indices.slice().sort((a, b) => {
            return parseInt(a.type) - parseInt(b.type);
        });

        const dateObj = new Date(targetDate);
        const weekday = getWeekday(dateObj.getDay());
        const month = dateObj.getMonth() + 1;
        const day = dateObj.getDate();
        const formattedDate = `${month}月${day}日 (${weekday})`;

        console.log("\n" + "=".repeat(50));
        console.log("📊 全部生活指数 - " + formattedDate);
        console.log("📍 " + province + city + district);
        console.log("=".repeat(50));

        sortedIndices.forEach((index) => {
            const indexInfo = indexTypeMap[String(index.type)] || { name: "未知指数", emoji: "❓" };
            console.log(`\n${indexInfo.emoji} ${indexInfo.name} (类型${index.type})`);
            console.log(`   等级: ${index.category} (${index.level}级)`);
            if (index.text && index.text.trim()) {
                console.log(`   描述: ${index.text}`);
            }
        });

        console.log("\n" + "=".repeat(50));
        console.log(`✅ 共获取 ${sortedIndices.length} 个生活指数`);
        console.log("=".repeat(50) + "\n");

    } catch (e) {
        console.log("❌ 生活指数记录失败:", e.message);
        logDefaultLivingIndices(province, city, district, targetDate);
    }
}

// === 记录默认生活指数到日志（当API失败时使用） ===
function logDefaultLivingIndices(province, city, district, targetDate) {
    try {
        const dateObj = targetDate ? new Date(targetDate) : new Date();
        const weekday = getWeekday(dateObj.getDay());
        const month = dateObj.getMonth() + 1;
        const day = dateObj.getDate();
        const formattedDate = `${month}月${day}日 (${weekday})`;

        console.log("\n" + "=".repeat(50));
        console.log("📊 生活指数获取失败 - 显示默认值");
        console.log("📍 " + province + city + district + " " + formattedDate);
        console.log("=".repeat(50));
        console.log("\n⚠️ 生活指数数据获取失败，API可能暂时不可用");
        console.log("=".repeat(50) + "\n");

    } catch (e) {
        console.log("❌ 默认生活指数记录失败:", e.message);
    }
}

// === 辅助函数 ===

// 提取三个核心生活指数的详细描述（去掉类型和等级，只保留指数名+描述）
function formatCoreIndicesDetail(indices) {
    if (!Array.isArray(indices) || indices.length === 0) return "";

    const map = {};
    indices.forEach(item => {
        map[String(item.type)] = item;
    });

    const lines = [];
    if (map["3"] && map["3"].text) {
        lines.push(`👕 穿衣：${map["3"].text}`);
    }
    if (map["5"] && map["5"].text) {
        lines.push(`☀️ 紫外线：${map["5"].text}`);
    }
    if (map["9"] && map["9"].text) {
        lines.push(`🤧 感冒：${map["9"].text}`);
    }

    return lines.join("\n");
}

// 统一解析新版/旧版预警数据，返回标题、简短描述、完整描述、防御指南
function formatWarningDetail(warningData) {
    if (!warningData) return null;

    let alerts = [];
    if (Array.isArray(warningData)) {
        alerts = warningData;
    } else if (Array.isArray(warningData.alerts)) {
        alerts = warningData.alerts;
    } else if (Array.isArray(warningData.warning)) {
        alerts = warningData.warning;
    }

    if (alerts.length === 0) return null;

    const w = alerts[0];

    const colorMap = {
        white: "白色", gray: "灰色", green: "绿色", blue: "蓝色",
        yellow: "黄色", amber: "琥珀色", orange: "橙色",
        red: "红色", purple: "紫色", black: "黑色"
    };

    let title = "";
    if (w.headline) {
        title = w.headline;
    } else if (w.title) {
        title = w.title;
    } else if (w.typeName || w.level) {
        title = `${w.typeName || ""}${w.level || ""}预警`;
    } else if (w.eventType && w.eventType.name) {
        const colorCode = w.color && w.color.code ? colorMap[w.color.code] || w.color.code : "";
        title = `${w.eventType.name}${colorCode}预警`;
    } else {
        title = "气象预警生效中";
    }

    const fullDesc = (w.description || w.text || "").replace(/\s+/g, " ").trim();
    const instruction = (w.instruction || "").replace(/\s+/g, " ").trim();

    // 第二条通知空间充足，保留完整描述（上限适当放宽到180字以防极端过长）
    let shortDesc = fullDesc || instruction;
    if (shortDesc.length > 180) {
        shortDesc = shortDesc.slice(0, 179) + "…";
    }

    return {
        title,
        shortDesc,
        fullDesc,
        instruction
    };
}

// 从和风时间字符串提取 HH:mm
function formatTimeHM(timeStr) {
    if (!timeStr) return "";
    const match = String(timeStr).match(/(\d{2}:\d{2})/);
    return match ? match[1] : "";
}

// 检查是否是22:17及之后
function isLastRunTime() {
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    return hour > 22 || (hour === 22 && minute >= 17);
}

// 获取当前时间字符串
function getCurrentTime() {
    const now = new Date();
    const hour = now.getHours().toString().padStart(2, '0');
    const minute = now.getMinutes().toString().padStart(2, '0');
    const second = now.getSeconds().toString().padStart(2, '0');
    return `${hour}:${minute}:${second}`;
}

// 获取和风天气官方图标
function getHeWeatherIcon(iconCode) {
    if (iconCode) {
        return `https://cdn.heweather.com/cond_icon/${iconCode}.png`;
    }
    return "https://cdn.heweather.com/cond_icon/100.png";
}

// 获取天气Emoji
function getWeatherEmoji(weatherText) {
    if (!weatherText) return "🌤️";

    if (weatherText.includes("晴")) {
        return "☀️";
    } else if (weatherText.includes("多云")) {
        return "⛅";
    } else if (weatherText.includes("阴")) {
        return "☁️";
    } else if (weatherText.includes("雨")) {
        if (weatherText.includes("雷阵雨")) {
            return "⛈️";
        } else if (weatherText.includes("小雨")) {
            return "🌦️";
        } else if (weatherText.includes("中雨") || weatherText.includes("大雨")) {
            return "🌧️";
        } else if (weatherText.includes("暴雨")) {
            return "⛈️";
        }
        return "🌧️";
    } else if (weatherText.includes("雪")) {
        if (weatherText.includes("小雪")) {
            return "🌨️";
        } else if (weatherText.includes("中雪") || weatherText.includes("大雪")) {
            return "❄️";
        } else if (weatherText.includes("暴雪")) {
            return "🌨️❄️";
        }
        return "❄️";
    } else if (weatherText.includes("雾") || weatherText.includes("霾")) {
        return "🌫️";
    } else if (weatherText.includes("沙尘")) {
        return "🌪️";
    }
    return "🌤️";
}

// 获取星期几
function getWeekday(day) {
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return weekdays[day];
}

// 错误处理
function handleError(title, message) {
    console.error(`❌ 错误: ${title} - ${message}`);
    $notification.post("❌ " + title, message, "");
    $done();
}

// === 启动脚本 ===
main();