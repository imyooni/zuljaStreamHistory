const USERS_PER_PAGE = 10;
const FOLDERS_PER_PAGE = 10;
const UNKNOWN_USER = "알 수 없는 사용자";
const STREAMER = "zuljanim";
const DEFAULT_FOLDER = "기본 폴더";
const DEFAULT_COLOR = "#808080"

const CACHE_KEY = "ssl_history_cache_v1";
const FOLDERS_KEY = "ssl_user_folders_v1";
const FOLDER_COLORS_KEY = "ssl_folder_colors";
const AVATAR_CACHE_KEY = "ssl_avatar_cache";
const DEFAULT_AVATAR =
    "https://static-cdn.jtvnw.net/user-default-pictures-uv/ebe4cd89-b4f4-4cd9-adac-2f30151b4209-profile_image-70x70.png";


let folders = {};

let allHistory = [];
let uniqueUsers = [];
let filteredUsers = [];
let currentFolderPage = 0;
let currentPage = 0;
let userLastSeen = new Map();
let streamerSongMap = new Map();
let openedFolder = null;
let selectedFolder = null;


function normalize(name) {
    const n = (name || "").trim().toLowerCase();
    return n === "" ? UNKNOWN_USER : n;
}


function mergeStreamerAliases(name) {
    const normalized = normalize(name);
    if (normalized === "zuljanim") return "zuljanim";
    if (normalized.includes("zulja")) return "zuljanim";
    if (normalized.includes("zulj") && normalized.length <= 10) return "zuljanim";
    return name;
}

function userPriority(name) {
    const n = normalize(name);
    const mergedName = mergeStreamerAliases(name);
    if (mergedName === "zuljanim") return 1;
    if (n === UNKNOWN_USER) return 2;
    return 3;
}


function normalizeText(text) {
    if (!text) return "";
    return text
        .toLowerCase()
        .trim()
        .replace(/[^\w\s가-힣]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}


async function getEntireHistory(username) {
    const all = [];
    const size = 100;
    let page = 0;
    while (true) {
        const url =
            `https://api.streamersonglist.com/v1/streamers/${username}/playHistory` +
            `?size=${size}&current=${page}&period=all`;
        const res = await fetch(url);
        const data = await res.json();
        const items = data.items || [];
        if (!items.length) break;
        all.push(...items);
        if (items.length < size) break;
        page++;
    }
    return all;
}


async function getStreamerSongList(username) {
    try {
        const url = `https://api.streamersonglist.com/v1/streamers/${username}/songs/export`;
        const res = await fetch(url);
        const data = await res.json();
        const songMap = new Map();
        if (data.items && Array.isArray(data.items)) {
            data.items.forEach(song => {
                const title = (song.title || "").trim();
                const artist = (song.artist || "").trim();
                const active = song.active || false
                const normalizedTitle = normalizeText(title);
                const normalizedArtist = normalizeText(artist);
                const normalizedFull = normalizeText(`${title} - ${artist}`);
                const songData = { title, artist, original: song, active };
                songMap.set(normalizedTitle, songData);
                songMap.set(normalizedFull, songData);
                const titleWithoutArtist = title.replace(artist, '').trim();
                if (titleWithoutArtist && titleWithoutArtist !== title) {
                    songMap.set(normalizeText(titleWithoutArtist), songData);
                }
            });
        }
        return songMap;
    } catch (error) {
        console.error("Failed to fetch song list:", error);
        return new Map();
    }
}


function isSongInStreamerList(songTitle, songArtist) {
    if (!streamerSongMap.size) return true;
    const normalizedTitle = normalizeText(songTitle);
    const normalizedArtist = normalizeText(songArtist);
    const fullKey =
        normalizeText(`${songTitle} - ${songArtist}`);
    if (streamerSongMap.has(fullKey)) {
        if (streamerSongMap.has(fullKey)) {
            const song = streamerSongMap.get(fullKey);
            return [true, song?.active === true];
        }
    }

    if (streamerSongMap.has(normalizedTitle)) {
        const matchedSong =
            streamerSongMap.get(normalizedTitle);
        const matchedArtist =
            normalizeText(matchedSong.artist);
        if (!normalizedArtist || !matchedArtist) {
            return true;
        }
        if (matchedArtist === normalizedArtist) {
            return true;
        }
    }

    return false;
}

/* ---------------- cache ---------------- */

function loadCache() {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function saveCache(data) {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
}


function loadAvatarCache() {
    try {
        return JSON.parse(
            localStorage.getItem(AVATAR_CACHE_KEY)
        ) || {};
    } catch {
        return {};
    }
}

function saveAvatarCache(cache) {
    localStorage.setItem(
        AVATAR_CACHE_KEY,
        JSON.stringify(cache)
    );
}

/* ---------------- users ---------------- */

function buildUsers() {
    const map = new Map();
    userLastSeen.clear();
    allHistory.forEach(item => {
        let raw = item.u || "";
        let name = raw.trim() === "" ? UNKNOWN_USER : raw;
        name = mergeStreamerAliases(name);
        const n = normalize(name);
        const timestamp = item.t || 0;

        if (!map.has(n)) {
            map.set(n, name);
            userLastSeen.set(n, timestamp);
        } else {
            const currentLastSeen = userLastSeen.get(n);
            if (timestamp > currentLastSeen) {
                userLastSeen.set(n, timestamp);
            }
        }
    });

    uniqueUsers = [...map.values()].sort((a, b) => {
        const pa = userPriority(a);
        const pb = userPriority(b);
        if (pa !== pb) return pa - pb;
        const lastSeenA = userLastSeen.get(normalize(a)) || 0;
        const lastSeenB = userLastSeen.get(normalize(b)) || 0;
        return lastSeenB - lastSeenA;
    });

    filteredUsers = [...uniqueUsers];
}

/* ---------------- render users ---------------- */

const contextMenu = document.getElementById("contextMenu");
let selectedUser = null;
document.addEventListener("click", (e) => {
    if (
        e.target.closest(".contextMenu") ||
        e.target.closest(".folderColorInput")
    ) {
        return;
    }
    contextMenu.style.display = "none";
});

function renderUsers() {
    const el = document.getElementById("users");
    if (!el) return;
    el.innerHTML = "";
    const folderEntries = Object.entries(folders);
    const totalFolders = folderEntries.length;
    const folderMax = Math.max(
        1,
        Math.ceil(totalFolders / FOLDERS_PER_PAGE)
    );
    currentFolderPage = Math.min(currentFolderPage, folderMax - 1);

    if (!openedFolder) {

    const searchValue =
        searchInput.value.toLowerCase().trim();

    const filteredFolders =
        !searchValue
            ? folderEntries
            : folderEntries.filter(([folderName, users]) => {

                const folderMatch =
                    folderName
                        .toLowerCase()
                        .includes(searchValue);

                const userMatch =
                    users.some(user =>
                        user
                            .toLowerCase()
                            .includes(searchValue)
                    );

                return folderMatch || userMatch;
            });

    const totalFolders =
        filteredFolders.length;

    const folderMax = Math.max(
        1,
        Math.ceil(totalFolders / FOLDERS_PER_PAGE)
    );

    currentFolderPage = Math.min(
        currentFolderPage,
        folderMax - 1
    );

    const start =
        currentFolderPage * FOLDERS_PER_PAGE;

    const pagedFolders =
        filteredFolders.slice(
            start,
            start + FOLDERS_PER_PAGE
        );

    pageInfo.textContent =
        `폴더 ${currentFolderPage + 1} / ${folderMax}`;

    prevBtn.disabled =
        currentFolderPage === 0;

    firstBtn.disabled =
        currentFolderPage === 0;

    nextBtn.disabled =
        currentFolderPage >= folderMax - 1;

    lastBtn.disabled =
        currentFolderPage >= folderMax - 1;

    pagedFolders.forEach(([name, users]) => {

        const row =
            document.createElement("div");

        row.className = "folderRow";

        const folderItem =
            document.createElement("div");

        folderItem.className = "folderItem";

        if (folderColors[name]) {

            folderItem.style.setProperty(
                "--folder-color",
                folderColors[name]
            );
        }

        folderItem.innerHTML = `
            <i class="bi bi-folder-fill"></i>
            <span class="folderText">${name}</span>
        `;

        folderItem.onclick = () => {

            openedFolder = name;
            currentPage = 0;

            renderUsers();
        };

        const colorInput =
            document.createElement("input");

        colorInput.type = "color";

        colorInput.className =
            "folderColorInput";

        colorInput.value =
            folderColors[name] || DEFAULT_COLOR;

        colorInput.addEventListener("click", (e) => {
            e.stopPropagation();
        });

        colorInput.addEventListener("input", () => {

            folderColors[name] =
                colorInput.value;

            saveFolderColors();

            folderItem.style.setProperty(
                "--folder-color",
                colorInput.value
            );
        });

        const wrapper =
            document.createElement("div");

        wrapper.className =
            "folderRowWrap";

        wrapper.appendChild(folderItem);

        wrapper.appendChild(colorInput);

        el.appendChild(wrapper);
    });

    return;
}


    let users = folders[openedFolder] || [];
    const searchValue = searchInput.value.toLowerCase().trim();

    if (searchValue) {
        users = users.filter(user =>
            user.toLowerCase().includes(searchValue)
        );
    }

    const folderDiv = document.createElement("div");
    folderDiv.className = "folder";

    const folderItem = document.createElement("div");
    folderItem.className = "folderItem";

    if (folderColors[openedFolder]) {
        folderItem.style.setProperty(
            "--folder-color",
            folderColors[openedFolder]
        );
    }

    folderItem.innerHTML = `
        <i class="bi bi-folder2-open"></i>
        <span class="folderText">${openedFolder}</span>
    `;

    folderItem.onclick = () => {
        openedFolder = null;
        renderUsers();

    };

    folderDiv.appendChild(folderItem);
    const start = currentPage * USERS_PER_PAGE;
    const pagedUsers = users.slice(start, start + USERS_PER_PAGE);
    const userMax = Math.max(
        1,
        Math.ceil(users.length / USERS_PER_PAGE)
    );

    pageInfo.textContent = `페이지 ${currentPage + 1} / ${userMax}`;

    prevBtn.disabled = currentPage === 0;
    firstBtn.disabled = currentPage === 0;
    nextBtn.disabled = currentPage >= userMax - 1;
    lastBtn.disabled = currentPage >= userMax - 1;

    pagedUsers.forEach(user => {
        const btn = document.createElement("button");
        btn.className = "user";
        btn.textContent = user;
        btn.onclick = () => showUserHistory(user);
        btn.oncontextmenu = (e) => {
            e.preventDefault();
            selectedUser = user;
            const isSame = currentSelection === user;
            
            option_3_Btn.textContent = "폴더로 옮기기";
            option_1_Btn.style.display = "none";
            option_2_Btn.style.display = "none";
            const count = Object.keys(folders).length;
            if (count <= 1) return
            if (count > 1) {
                option_3_Btn.style.display = "flex";
            } else {
                option_3_Btn.style.display = "none";
            }

            contextMenu.style.display = "flex";
            contextMenu.style.left = `${e.clientX}px`;
            contextMenu.style.top = `${e.clientY}px`;
        };

        folderDiv.appendChild(btn);
    });

    el.appendChild(folderDiv);
}

// █ PAGINATION BUTTONS █

const nextBtn =
    document.getElementById("next");

if (nextBtn) {
    nextBtn.onclick = () => {
        if (!openedFolder) {
            const max =
                Math.ceil(
                    Object.keys(folders).length /
                    FOLDERS_PER_PAGE
                ) - 1;
            if (
                currentFolderPage < max
            ) {
                currentFolderPage++;
                renderUsers();
            }
            return;
        }
        const users =
            folders[openedFolder] || [];
        const max =
            Math.ceil(
                users.length /
                USERS_PER_PAGE
            ) - 1;
        if (currentPage < max) {
            currentPage++;
            renderUsers();
        }
    };
}

const prevBtn =
    document.getElementById("prev");
if (prevBtn) {
    prevBtn.onclick = () => {
        if (!openedFolder) {
            if (
                currentFolderPage > 0
            ) {
                currentFolderPage--;

                renderUsers();
            }
            return;
        }
        if (currentPage > 0) {
            currentPage--;
            renderUsers();
        }
    };
}

const firstBtn =
    document.getElementById("first");
if (firstBtn) {
    firstBtn.onclick = () => {
        if (!openedFolder) {
            currentFolderPage = 0;
        } else {
            currentPage = 0;
        }
        renderUsers();
    };
}

const lastBtn =
    document.getElementById("last");

if (lastBtn) {
    lastBtn.onclick = () => {
        if (!openedFolder) {
            currentFolderPage =
                Math.max(
                    0,
                    Math.ceil(
                        Object.keys(folders).length /
                        FOLDERS_PER_PAGE
                    ) - 1
                );
        } else {
            currentPage =
                Math.max(
                    0,
                    Math.ceil(
                        folders[openedFolder].length /
                        USERS_PER_PAGE
                    ) - 1
                );
        }
        renderUsers();
    };
}

/* ---------------- search ---------------- */

const searchInput = document.getElementById("searchInput");
if (searchInput) {
    searchInput.addEventListener("input", () => {
        currentPage = 0;
        renderUsers();
    });
}

/* ---------------- avatar ---------------- */

async function getStreamerInfo(name) {
    const cache = loadAvatarCache();
    if (name in cache) {
        return {
            profileImage: cache[name]
        };
    }
    try {
        const actualName =
            mergeStreamerAliases(name) === "zuljanim"
                ? "zuljanim"
                : name;
        const res = await fetch(
            `https://yunibot.onrender.com/api/streamer/${actualName}`
        );
        if (!res.ok) {
            cache[name] = null;
            saveAvatarCache(cache);
            return {
                profileImage: null
            };
        }
        const data = await res.json();
        cache[name] =
            data.profileImage || null;
        saveAvatarCache(cache);
        return {
            profileImage: cache[name]
        };
    } catch {
        cache[name] = null;
        saveAvatarCache(cache);
        return {
            profileImage: null
        };
    }
}

/* ---------------- history ---------------- */
let lastSelection = null

async function showUserHistory(username) {
    if (lastSelection == username) return
    lastSelection = username
    const container = document.getElementById("history");
    if (!container) return;
    container.innerHTML = "로딩중...";
    const norm = normalize(username);
    let info = ""
    if (username != UNKNOWN_USER) {
        info = await getStreamerInfo(username);
    }
    const avatar = info?.profileImage || DEFAULT_AVATAR;
    let fullname = username
    if (info && info.user && info.user.toLowerCase() != username.toLowerCase()) {
        fullname = `${info.user}(${username})`
    }
    const entries = allHistory.filter(item => {
        let itemName = item.u || "";
        itemName = itemName.trim() === "" ? UNKNOWN_USER : itemName;
        itemName = mergeStreamerAliases(itemName);
        return normalize(itemName) === norm;
    });
    entries.sort((a, b) => {
        return (b.t || 0) - (a.t || 0);
    });
    const lastRequestTime = entries.length > 0 ? entries[0].t : null;
    const songMap = new Map();
    entries.forEach(item => {
        const title = item.s || "";
        const artist = item.a || "";
        if (!title) return;
        const key = `${title}|${artist}`.toLowerCase();
        if (!songMap.has(key)) {
            songMap.set(key, {
                title: title,
                artist: artist,
                liveLearn: item.l,
                count: 1,
                fullName: artist ? `${title} - ${artist}` : title
            });
        } else {
            songMap.get(key).count++;
        }
    });

    const songs = [...songMap.values()].sort((a, b) => b.count - a.count);
    const total = songs.reduce((a, b) => a + b.count, 0);

    let lastRequestText = "";
    if (lastRequestTime) {
        const lastRequestDate = new Date(lastRequestTime);
        const now = new Date();
        const timeDiff = now - lastRequestDate;

        if (timeDiff < 60000) {
            lastRequestText = "• 마지막 요청: 방금 전";
        } else if (timeDiff < 3600000) {
            const minutes = Math.floor(timeDiff / 60000);
            lastRequestText = `• 마지막 요청: ${minutes}분 전`;
        } else if (timeDiff < 86400000) {
            const hours = Math.floor(timeDiff / 3600000);
            lastRequestText = `• 마지막 요청: ${hours}시간 전`;
        } else if (timeDiff < 604800000) {
            const days = Math.floor(timeDiff / 86400000);
            lastRequestText = `• 마지막 요청: ${days}일 전`;
        } else {
            lastRequestText = `• 마지막 요청: ${lastRequestDate.toLocaleDateString('ko-KR', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            })}`;
        }
    }

    container.innerHTML = `
<div class="historyTop">
  <img class="avatar" src="${avatar}">
  <div>
    <div class="username">${fullname}</div>
    <div class="user_desc">
      ${total} 요청 • ${songs.length} 노래 ${lastRequestText}
    </div>
  </div>
</div>

<div id="songsList"></div>
`;
    const songsList = document.getElementById("songsList");

    songs.forEach((s, index) => {
        const div = document.createElement("div");
        div.className = "song";
        let mostRequested = false

        if (index === 0 && songs.length > 1 && s.count > 1) {
            div.classList.add("firstSong");
            mostRequested = true
        }

        const cleanArtist = (s.artist || "").trim();
        const displayArtist =
            cleanArtist === "" ? "아티스트 없음" : cleanArtist;
        const noArtist = cleanArtist === "";
        const liveLearn = s.liveLearn


        const songResult = isSongInStreamerList(s.title, s.artist);
        let inactive = false
        if (Array.isArray(songResult)) {

            const [songExists, isActive] = songResult;

            if (!songResult[1]) {
                inactive = true
                div.classList.add("song-not-active");
            }
        }


        if (!songResult) {
            div.classList.add("song-not-in-list");
        }

        div.innerHTML = `
    <button class="copyBtn">
        <i class="bi bi-clipboard-fill"></i>
    </button>

    <div class="songCount">
        ${s.count}회
    </div>

    <div class="songItem">
        <span class="songTitle">
            ${escapeHtml(s.title)}
        </span>
        <span> - </span>
        <span class="songArtist ${noArtist ? "noArtist" : ""}">
            ${escapeHtml(displayArtist)}
        </span>

        ${!songResult ? '<span class="warning-badge">라이브런</span>' : ''}
        ${inactive ? '<span class="inactive-badge">비활성화</span>' : ''}

        ${mostRequested ? '<span class="mostRequested-badge">최다 요청</span>' : ''}
    </div>
`;

        const btn = div.querySelector(".copyBtn");
        btn.onclick = async (e) => {
            const copyText = s.artist ? `${s.title} - ${s.artist}` : s.title;
            navigator.clipboard.writeText(copyText);

            const t = document.createElement("div");
            t.className = "inlineToast";
            t.textContent = "복사됨";

            document.body.appendChild(t);

            requestAnimationFrame(() => {
                const rect = btn.getBoundingClientRect();

                const x = rect.left + rect.width / 2;
                const y = rect.bottom + 8;

                t.style.left = `${x}px`;
                t.style.top = `${y}px`;

                requestAnimationFrame(() => {
                    t.style.opacity = "1";
                });
            });

            setTimeout(() => t.remove(), 700);
        };

        songsList.appendChild(div);
    });
}

function escapeHtml(str) {
    if (!str) return "";
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}


/* ---------------- start ---------------- */
async function refreshData() {
    const raw = await getEntireHistory("zuljanim");

    allHistory = raw.map(i => {

        let title = "";
        let artist = "";
        let liveLearn = false
        if (i.nonlistSong) liveLearn = true
        if (i.song) {

            title = i.song.title || "";
            artist = i.song.artist || "";

        } else if (i.nonlistSong) {

            const parts = i.nonlistSong.split(" / ");

            title = parts[0]?.trim() || i.nonlistSong;
            artist = parts[1]?.trim() || "";
        }

        return {
            u: i.requests?.[0]?.name || "",
            s: title,
            a: artist,
            l: liveLearn,
            t: new Date(i.playedAt || i.createdAt || 0).getTime()
        };
    });
    saveCache(allHistory);
}

const refreshBtn = document.getElementById("refreshBtn");
const loadingScreen = document.getElementById("loadingScreen");

let currentSelection = null
const option_1_Btn =
    document.getElementById("option_1_Btn");

const option_2_Btn =
    document.getElementById("option_2_Btn");
const option_3_Btn =
    document.getElementById("option_3_Btn");

option_2_Btn.onclick = () => {
    deleteFolder(selectedFolder)
    contextMenu.style.display = "none";
}

option_1_Btn.onclick = () => {
    if (!openedFolder && selectedFolder) {
        const folderElement =
            [...document.querySelectorAll(".folderItem")]
                .find(el =>
                    el.querySelector(".folderText")
                        ?.textContent.trim() === selectedFolder
                );
        if (!folderElement) return;
        const text =
            folderElement.querySelector(".folderText");
        const input =
            document.createElement("input");
        input.className =
            "folderRenameInput";
        input.value = selectedFolder;
        text.replaceWith(input);
        input.focus();
        input.select();
        function finishRename() {
            const trimmed =
                input.value.trim();
            if (!trimmed) {
                renderUsers();
                return;
            }
            if (
                folders[trimmed] &&
                trimmed !== selectedFolder
            ) {
                renderUsers();
                return;
            }
            const entries =
                Object.entries(folders);
            const newFolders = {};
            entries.forEach(([key, value]) => {
                if (key === selectedFolder) {
                    newFolders[trimmed] = value;
                } else {
                    newFolders[key] = value;
                }
            });

            if (folderColors[selectedFolder]) {
                folderColors[trimmed] = folderColors[selectedFolder];
                delete folderColors[selectedFolder];
                saveFolderColors();
            }

            folders = newFolders;

            if (openedFolder === selectedFolder) {
                openedFolder = trimmed;
            }
            saveFolders();
            renderUsers();
        }

        input.onkeydown = (e) => {
            if (e.key === "Enter") {
                finishRename();
            }
            if (e.key === "Escape") {
                renderUsers();
            }
        };

        input.onblur = finishRename;
    }

    contextMenu.style.display = "none";
};

// █ COLOR PICKER █ //



const moveToBtn =
    document.querySelector(".moveToFolders");

const foldersHeaderBtn =
    document.getElementById("foldersHeader");

const foldersList =
    document.getElementById("foldersList");

option_3_Btn.onclick = () => {

    moveToBtn.style.display = "flex";

    foldersHeaderBtn.textContent =
        "폴더로 옮기기:";
    contextMenu.style.display = "none";
    renderFoldersList();
};

moveToBtn.onclick = (e) => {

    if (e.target === moveToBtn) {
        moveToBtn.style.display = "none";
    }
};

function renderFoldersList() {
    foldersList.innerHTML = "";
    Object.keys(folders)
        .filter(folderName => {
            if (folderName === openedFolder) {
                return false;
            }
            return !folders[folderName]
                .includes(selectedUser);
        })

        .forEach(folderName => {
            const btn =
                document.createElement("button");
            btn.className = "folderElement";
            if (folderColors[folderName]) {
                btn.style.setProperty(
                    "--folder-color",
                    folderColors[folderName]
                );
            }
            btn.innerHTML = `
                <i class="bi bi-folder-fill"></i>

                <span class="folderText">
                    ${folderName}
                </span>
            `;
            btn.onclick = () => {
                addUserToFolder(
                    folderName,
                    selectedUser
                );
                moveToBtn.style.display = "none";
                renderUsers();
            };
            foldersList.appendChild(btn);
        });
}

if (refreshBtn) {
    refreshBtn.onclick = async () => {
        refreshBtn.disabled = true;
        loadingScreen.style.display = "flex";
        refreshBtn.innerHTML =
            '<i class="bi bi-arrow-clockwise spin"></i>';
        await refreshData();
        buildUsers();
        renderUsers();
        loadingScreen.style.display = "none";
        refreshBtn.disabled = false;
        refreshBtn.innerHTML =
            '<i class="bi bi-arrow-clockwise"></i>';
    };
}

document.addEventListener("contextmenu", (e) => {
    const folder =
        e.target.closest(".folderItem");
    if (!folder) return;
    e.preventDefault();
    e.stopPropagation();
    const text =
        folder.querySelector(".folderText");
    selectedFolder =
        text.textContent.trim();
    if (selectedFolder === DEFAULT_FOLDER) return


    option_3_Btn.style.display = "none"
    option_1_Btn.style.display = "flex";
    option_2_Btn.style.display = "flex";
    option_1_Btn.textContent = "폴더 이름 변경"
    option_2_Btn.textContent = "폴더 삭제"
    contextMenu.style.display = "flex";
    contextMenu.style.left =
        `${e.clientX}px`;
    contextMenu.style.top =
        `${e.clientY}px`;
});

let touchTimer = null;

document.addEventListener("touchstart", (e) => {
    const folder =
        e.target.closest(".folderItem");
    if (!folder) return;
    touchTimer = setTimeout(() => {
        const text =
            folder.querySelector(".folderText");
        selectedFolder =
            text.textContent.trim();
        if (selectedFolder === DEFAULT_FOLDER) {
            option_1_Btn.style.display = "none";
        } else {
            option_1_Btn.style.display = "flex";
        }
     
        contextMenu.style.display = "flex";
        const touch = e.touches[0];
        contextMenu.style.left =
            `${touch.clientX}px`;
        contextMenu.style.top =
            `${touch.clientY}px`;
    }, 500);
});

document.addEventListener("touchend", () => {
    clearTimeout(touchTimer);
});

document.addEventListener("touchmove", () => {
    clearTimeout(touchTimer);
});

// █ FOLDERS █ //
const foldersBtn =
    document.getElementById("foldersBtn");

foldersBtn.onclick = () => {

    const count =
        Object.keys(folders).length + 1;

    createFolder(`새 폴더 ${count}`);

    buildUsers();
    renderUsers();
};

function createFolder(name) {

    if (!name.trim()) return;

    if (!folders[name]) {
        folders[name] = [];
        saveFolders();
    }
}

function deleteFolder(folderName) {

    if (
        !folders[folderName] ||
        folderName === DEFAULT_FOLDER
    ) {
        return;
    }

    if (!folders[DEFAULT_FOLDER]) {
        folders[DEFAULT_FOLDER] = [];
    }

    folders[folderName].forEach(user => {

        if (!folders[DEFAULT_FOLDER].includes(user)) {
            folders[DEFAULT_FOLDER].push(user);
        }
    });

    delete folders[folderName];
    if (folderColors[folderName]) {
        delete folderColors[folderName];
        saveFolderColors();
    }
    sortFolderUsers(DEFAULT_FOLDER);
    if (openedFolder === folderName) {
        openedFolder = null;
    }
    saveFolders();
    renderUsers();
}

function loadFolders() {
    try {
        return JSON.parse(
            localStorage.getItem(FOLDERS_KEY)
        ) || {};
    } catch {
        return {};
    }
}

function saveFolders() {
    localStorage.setItem(
        FOLDERS_KEY,
        JSON.stringify(folders)
    );
}

function sortFolderUsers(folderName) {
    if (!folders[folderName]) return;
    folders[folderName].sort((a, b) => {
        const pa = userPriority(a);
        const pb = userPriority(b);
        if (pa !== pb) {
            return pa - pb;
        }
        const lastSeenA =
            userLastSeen.get(normalize(a)) || 0;
        const lastSeenB =
            userLastSeen.get(normalize(b)) || 0;
        return lastSeenB - lastSeenA;
    });
}

function addUserToFolder(folderName, username) {
    Object.keys(folders).forEach(name => {
        folders[name] =
            folders[name].filter(
                u => u !== username
            );
    });
    if (!folders[folderName]) {
        folders[folderName] = [];
    }
    folders[folderName].push(username);
    Object.keys(folders).forEach(name => {
        sortFolderUsers(name);
    });
    saveFolders();
}

function removeUserFromFolder(folderName, username) {
    if (!folders[folderName]) return;
    folders[folderName] =
        folders[folderName].filter(
            u => u !== username
        );
    saveFolders();
}

function syncDefaultFolder() {
    if (!folders[DEFAULT_FOLDER]) {
        folders[DEFAULT_FOLDER] = [];
    }
    Object.keys(folders).forEach(folderName => {
        folders[folderName] =
            folders[folderName].filter(user =>
                uniqueUsers.includes(user)
            );
    });
    const assignedUsers = new Set();
    Object.entries(folders).forEach(([folderName, users]) => {
        if (folderName === DEFAULT_FOLDER) {
            return;
        }
        users.forEach(user => {
            assignedUsers.add(user);
        });
    });
    folders[DEFAULT_FOLDER] =
        uniqueUsers.filter(user =>
            !assignedUsers.has(user)
        );
    Object.keys(folders).forEach(name => {
        sortFolderUsers(name);
    });
    saveFolders();
}

let folderColors =
    JSON.parse(
        localStorage.getItem(FOLDER_COLORS_KEY)
    ) || {};
function saveFolderColors() {
    localStorage.setItem(
        FOLDER_COLORS_KEY,
        JSON.stringify(folderColors)
    );
}

// █ START █ //
(async () => {
    streamerSongMap =
        await getStreamerSongList("zuljanim");
    const cached = loadCache();
    if (cached) {
        allHistory = cached;
    } else {
        await refreshData();
    }
    folders = loadFolders();
    buildUsers();
    syncDefaultFolder();
    currentPage = 0;
    currentFolderPage = 0;
    if (
        openedFolder &&
        !folders[openedFolder]
    ) {
        openedFolder = null;
    }
    renderUsers();
    showUserHistory(UNKNOWN_USER);
    if (loadingScreen) {
        loadingScreen.style.display = "none";
    }
})();
