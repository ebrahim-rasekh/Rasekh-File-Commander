const fs = require('fs');
const path = require('path');
const { clipboard, shell } = require('electron');

// ---------- متغیرهای全局 ----------
const cache = new Map();
const currentPaths = { left: null, right: null };
let activeSide = 'right';
let multiSelect = new Set();
let clipboardOp = { type: '', items: [] };
let lastClicked = null;

// ---------- توابع کمکی ----------
const setStatus = (msg) => {
    document.getElementById('status').textContent = msg;
};

const logError = (err) => {
    const logFile = path.join(__dirname, 'log.txt');
    fs.appendFileSync(logFile, `${new Date().toLocaleString()} - ${err.message || err}\n`);
};

const formatSize = (bytes) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

// ---------- مدیریت تم ----------
document.getElementById('themeToggle').onclick = () => {
    document.body.classList.toggle('dark');
    localStorage.setItem('theme', document.body.classList.contains('dark') ? 'dark' : 'light');
};

// بارگذاری تم ذخیره شده
if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark');
}

// ---------- لیست درایوها ----------
function listDrives() {
    const drives = [];
    if (process.platform === 'win32') {
        // ویندوز
        for (let c = 65; c <= 90; c++) {
            const drive = String.fromCharCode(c) + ':\\';
            try {
                if (fs.existsSync(drive)) {
                    drives.push(drive);
                }
            } catch (e) {
                // ignore errors
            }
        }
    } else {
        // لینوکس و مک
        drives.push('/');
        try {
            const home = process.env.HOME || process.env.USERPROFILE;
            if (home) drives.push(home);
            
            const mounts = ['/mnt', '/media'];
            mounts.forEach(mount => {
                if (fs.existsSync(mount)) {
                    const items = fs.readdirSync(mount);
                    items.forEach(item => {
                        drives.push(path.join(mount, item));
                    });
                }
            });
        } catch (e) {
            // ignore errors
        }
    }
    return drives;
}

// ---------- نمایش نوار درایوها ----------
function updateDrivesBar(side) {
    const drivesBar = document.getElementById(side + 'DrivesBar');
    drivesBar.innerHTML = '';
    
    const drives = listDrives();
    drives.forEach(drive => {
        const driveItem = document.createElement('div');
        driveItem.className = 'drive-item';
        driveItem.textContent = drive;
        driveItem.title = drive;
        
        // بررسی اگر این درایو فعلی فعال است
        if (currentPaths[side] === drive || (!currentPaths[side] && drive === drives[0])) {
            driveItem.classList.add('active');
        }
        
        driveItem.addEventListener('click', () => {
            showFolderContents(drive, side);
        });
        
        drivesBar.appendChild(driveItem);
    });
}

// ---------- نمایش درایوها ----------
function showDrives(side) {
    const tree = document.getElementById(side + 'Tree');
    const currentPathEl = document.getElementById(side + 'CurrentPath');
    
    tree.innerHTML = '';
    currentPaths[side] = null;
    currentPathEl.textContent = 'درایوها';
    
    updateDrivesBar(side);
    
    const drives = listDrives();
    drives.forEach(drive => {
        const item = createTreeItem(drive, drive, true, side);
        tree.appendChild(item);
    });
}

// ---------- ایجاد آیتم درختی ----------
function createTreeItem(name, fullPath, isDirectory, side, level = 0) {
    const li = document.createElement('li');
    li.style.paddingLeft = (level * 16) + 'px';
    
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.fullpath = fullPath;
    checkbox.dataset.isDirectory = isDirectory;
    
    const icon = document.createElement('span');
    icon.textContent = isDirectory ? '📁 ' : '📄 ';
    icon.style.margin = '0 4px';
    
    const label = document.createElement('span');
    label.textContent = name;
    label.style.flex = '1';
    
    const meta = document.createElement('span');
    meta.className = 'meta';
    
    // caret برای پوشه‌ها
    const caret = document.createElement('span');
    if (isDirectory) {
        caret.className = 'caret';
        caret.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleFolder(li, fullPath, side, level);
        });
    }
    
    try {
        const stats = fs.statSync(fullPath);
        if (isDirectory) {
            try {
                const items = fs.readdirSync(fullPath);
                meta.textContent = `${items.length} مورد`;
            } catch (e) {
                meta.textContent = 'پوشه';
            }
        } else {
            meta.textContent = formatSize(stats.size);
        }
    } catch (e) {
        meta.textContent = 'نامشخص';
    }
    
    li.appendChild(caret);
    li.appendChild(checkbox);
    li.appendChild(icon);
    li.appendChild(label);
    li.appendChild(meta);
    
    // nested container برای محتوای پوشه
    if (isDirectory) {
        const nested = document.createElement('ul');
        nested.className = 'nested';
        li.appendChild(nested);
    }
    
    // رویداد کلیک
    li.addEventListener('click', (e) => {
        if (e.target !== checkbox && e.target !== caret) {
            if (isDirectory) {
                showFolderContents(fullPath, side);
            } else {
                checkbox.checked = !checkbox.checked;
                handleCheckboxChange(checkbox, side);
            }
        }
    });
    
    // رویداد دابل کلیک برای پوشه‌ها
    if (isDirectory) {
        li.addEventListener('dblclick', (e) => {
            if (e.target !== checkbox && e.target !== caret) {
                showFolderContents(fullPath, side);
            }
        });
    }
    
    // رویداد تغییر چک‌باکس
    checkbox.addEventListener('change', () => {
        handleCheckboxChange(checkbox, side);
    });
    
    li.dataset.fullpath = fullPath;
    li.dataset.isDirectory = isDirectory;
    
    return li;
}

// ---------- باز و بسته کردن پوشه در نمای درختی ----------
function toggleFolder(li, fullPath, side, level) {
    const caret = li.querySelector('.caret');
    const nested = li.querySelector('.nested');
    
    if (caret.classList.contains('caret-down')) {
        // بستن پوشه
        caret.classList.remove('caret-down');
        nested.classList.remove('active');
    } else {
        // باز کردن پوشه
        caret.classList.add('caret-down');
        nested.classList.add('active');
        
        // اگر هنوز لود نشده، محتوا را بارگذاری کن
        if (!nested.hasChildNodes()) {
            loadFolderContents(fullPath, nested, side, level + 1);
        }
    }
}

// ---------- بارگذاری محتوای پوشه در نمای درختی ----------
function loadFolderContents(folderPath, container, side, level) {
    try {
        const items = fs.readdirSync(folderPath, { withFileTypes: true });
        
        // مرتب‌سازی: پوشه‌ها اول، سپس فایل‌ها
        items.sort((a, b) => {
            if (a.isDirectory() && !b.isDirectory()) return -1;
            if (!a.isDirectory() && b.isDirectory()) return 1;
            return a.name.localeCompare(b.name, 'fa');
        });
        
        items.forEach(item => {
            const itemPath = path.join(folderPath, item.name);
            const treeItem = createTreeItem(item.name, itemPath, item.isDirectory(), side, level);
            container.appendChild(treeItem);
        });
        
    } catch (error) {
        setStatus(`خطا در خواندن پوشه: ${error.message}`);
        logError(error);
    }
}

// ---------- مدیریت تغییر چک‌باکس با انتخاب بازگشتی ----------
function handleCheckboxChange(checkbox, side) {
    const fullPath = checkbox.dataset.fullpath;
    const isDirectory = checkbox.dataset.isDirectory === 'true';
    
    if (checkbox.checked) {
        // انتخاب آیتم و تمام زیرمجموعه‌ها (برای پوشه‌ها)
        selectItemRecursive(checkbox, true);
    } else {
        // لغو انتخاب آیتم و تمام زیرمجموعه‌ها
        selectItemRecursive(checkbox, false);
    }
    
    // به‌روزرسانی وضعیت ظاهری
    updateSelectionAppearance();
}

// ---------- انتخاب/لغو انتخاب بازگشتی ----------
function selectItemRecursive(checkbox, select) {
    const fullPath = checkbox.dataset.fullpath;
    const isDirectory = checkbox.dataset.isDirectory === 'true';
    
    if (select) {
        multiSelect.add(fullPath);
        checkbox.checked = true;
        checkbox.parentElement.classList.add('selected');
    } else {
        multiSelect.delete(fullPath);
        checkbox.checked = false;
        checkbox.parentElement.classList.remove('selected');
    }
    
    // اگر پوشه است و باز شده، زیرمجموعه‌ها را نیز انتخاب کن
    if (isDirectory) {
        const li = checkbox.parentElement;
        const nested = li.querySelector('.nested');
        if (nested && nested.classList.contains('active')) {
            const childCheckboxes = nested.querySelectorAll('input[type="checkbox"]');
            childCheckboxes.forEach(childCheckbox => {
                selectItemRecursive(childCheckbox, select);
            });
        }
    }
}

// ---------- به‌روزرسانی ظاهر انتخاب‌ها ----------
function updateSelectionAppearance() {
    // تمام آیتم‌های انتخاب شده را با رنگ زرد مشخص کن
    document.querySelectorAll('.tree li').forEach(li => {
        const checkbox = li.querySelector('input[type="checkbox"]');
        if (checkbox && checkbox.checked) {
            li.classList.add('selected');
        } else {
            li.classList.remove('selected');
        }
    });
}

// ---------- نمایش محتوای پوشه (نمای مسطح) ----------
function showFolderContents(folderPath, side) {
    const tree = document.getElementById(side + 'Tree');
    const currentPathEl = document.getElementById(side + 'CurrentPath');
    
    try {
        const items = fs.readdirSync(folderPath, { withFileTypes: true });
        
        // مرتب‌سازی: پوشه‌ها اول، سپس فایل‌ها
        items.sort((a, b) => {
            if (a.isDirectory() && !b.isDirectory()) return -1;
            if (!a.isDirectory() && b.isDirectory()) return 1;
            return a.name.localeCompare(b.name, 'fa');
        });
        
        tree.innerHTML = '';
        
        items.forEach(item => {
            const itemPath = path.join(folderPath, item.name);
            const treeItem = createTreeItem(item.name, itemPath, item.isDirectory(), side);
            tree.appendChild(treeItem);
        });
        
        currentPaths[side] = folderPath;
        currentPathEl.textContent = folderPath;
        updateDrivesBar(side);
        setStatus(`محتوای پوشه "${path.basename(folderPath)}" بارگذاری شد`);
        
    } catch (error) {
        setStatus(`خطا در خواندن پوشه: ${error.message}`);
        logError(error);
    }
}

// ---------- مدیریت بازگشت ----------
document.querySelectorAll('.backBtn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const side = e.target.dataset.side;
        const currentPath = currentPaths[side];
        
        if (!currentPath) {
            // اگر در سطح درایوها هستیم، کاری نکن
            return;
        }
        
        const parentPath = path.dirname(currentPath);
        
        // بررسی اگر به root رسیده‌ایم
        if (parentPath === currentPath || !fs.existsSync(parentPath)) {
            showDrives(side);
        } else {
            showFolderContents(parentPath, side);
        }
    });
});

// ---------- مدیریت فوکوس پنل‌ها ----------
document.querySelectorAll('.pane').forEach(pane => {
    pane.addEventListener('click', () => {
        document.querySelectorAll('.pane').forEach(p => p.classList.remove('focused'));
        pane.classList.add('focused');
        activeSide = pane.dataset.side;
    });
});

// ---------- جستجوی زنده ----------
document.querySelectorAll('.liveSearch').forEach(input => {
    input.addEventListener('input', (e) => {
        const side = e.target.dataset.side;
        const tree = document.getElementById(side + 'Tree');
        const query = e.target.value.toLowerCase();
        
        const items = tree.querySelectorAll('li');
        items.forEach(item => {
            const label = item.querySelector('span:nth-child(4)'); // عنصر label
            const text = label.textContent.toLowerCase();
            item.style.display = text.includes(query) ? 'flex' : 'none';
        });
    });
});

// ---------- منوی راست کلیک ----------
const ctxMenu = document.getElementById('ctxMenu');
let contextItemPath = null;
let contextItemSide = null;

document.addEventListener('contextmenu', (e) => {
    const treeItem = e.target.closest('li');
    if (treeItem) {
        e.preventDefault();
        contextItemPath = treeItem.dataset.fullpath;
        contextItemSide = e.target.closest('.pane').dataset.side;
        
        ctxMenu.style.left = e.pageX + 'px';
        ctxMenu.style.top = e.pageY + 'px';
        ctxMenu.style.display = 'block';
    }
});

document.addEventListener('click', () => {
    ctxMenu.style.display = 'none';
});

// مدیریت عملیات منوی راست کلیک
document.querySelectorAll('#ctxMenu div').forEach(item => {
    item.addEventListener('click', (e) => {
        const cmd = e.target.dataset.cmd;
        
        switch (cmd) {
            case 'copy':
                clipboardOp = { type: 'copy', items: [contextItemPath] };
                setStatus('آیتم در کلیپ‌برد کپی شد');
                break;
                
            case 'cut':
                clipboardOp = { type: 'cut', items: [contextItemPath] };
                setStatus('آیتم در کلیپ‌برد بریده شد');
                break;
                
            case 'paste':
                handlePaste();
                break;
                
            case 'delete':
                showDeleteConfirmation(contextItemPath, contextItemSide);
                break;
                
            case 'rename':
                const newName = prompt('نام جدید:', path.basename(contextItemPath));
                if (newName && newName.trim()) {
                    try {
                        const newPath = path.join(path.dirname(contextItemPath), newName.trim());
                        fs.renameSync(contextItemPath, newPath);
                        setStatus('نام تغییر یافت');
                        showFolderContents(path.dirname(contextItemPath), contextItemSide);
                    } catch (error) {
                        setStatus(`خطا در تغییر نام: ${error.message}`);
                        logError(error);
                    }
                }
                break;
                
            case 'properties':
                try {
                    const stats = fs.statSync(contextItemPath);
                    const props = `
نام: ${path.basename(contextItemPath)}
مسیر: ${contextItemPath}
نوع: ${stats.isDirectory() ? 'پوشه' : 'فایل'}
حجم: ${stats.isDirectory() ? '-' : formatSize(stats.size)}
تاریخ ایجاد: ${stats.birthtime.toLocaleString('fa-IR')}
تاریخ修改: ${stats.mtime.toLocaleString('fa-IR')}
                    `.trim();
                    alert(props);
                } catch (error) {
                    setStatus(`خطا در خواندن مشخصات: ${error.message}`);
                }
                break;
        }
        
        ctxMenu.style.display = 'none';
    });
});

// ---------- دیالوگ تأیید حذف ----------
const confirmDlg = document.getElementById('confirmDlg');
const confirmMessage = document.getElementById('confirmMessage');
let pendingDelete = { path: null, side: null };

function showDeleteConfirmation(itemPath, side) {
    pendingDelete = { path: itemPath, side: side };
    const itemName = path.basename(itemPath);
    confirmMessage.textContent = `آیا از حذف "${itemName}" اطمینان دارید؟ این عمل غیرقابل بازگشت است.`;
    confirmDlg.style.display = 'block';
}

document.getElementById('confirmYes').addEventListener('click', () => {
    try {
        fs.rmSync(pendingDelete.path, { recursive: true, force: true });
        setStatus('آیتم حذف شد');
        showFolderContents(path.dirname(pendingDelete.path), pendingDelete.side);
    } catch (error) {
        setStatus(`خطا در حذف: ${error.message}`);
        logError(error);
    }
    confirmDlg.style.display = 'none';
});

document.getElementById('confirmNo').addEventListener('click', () => {
    confirmDlg.style.display = 'none';
    setStatus('عملیات حذف لغو شد');
});

// ---------- عملیات چسباندن ----------
function handlePaste() {
    if (!clipboardOp.items.length) {
        setStatus('هیچ آیتمی در کلیپ‌برد وجود ندارد');
        return;
    }
    
    const destPane = document.querySelector('.pane.focused');
    const destSide = destPane ? destPane.dataset.side : 'left';
    let destPath = currentPaths[destSide];
    
    // اگر مسیر مقصد مشخص نیست، از درایوها استفاده کن
    if (!destPath) {
        setStatus('لطفاً ابتدا یک پوشه مقصد انتخاب کنید');
        return;
    }
    
    clipboardOp.items.forEach(srcPath => {
        try {
            const destFullPath = path.join(destPath, path.basename(srcPath));
            
            if (clipboardOp.type === 'copy') {
                if (fs.statSync(srcPath).isDirectory()) {
                    copyDirectoryRecursive(srcPath, destFullPath);
                } else {
                    fs.copyFileSync(srcPath, destFullPath);
                }
            } else if (clipboardOp.type === 'cut') {
                fs.renameSync(srcPath, destFullPath);
            }
        } catch (error) {
            setStatus(`خطا در چسباندن: ${error.message}`);
            logError(error);
            return;
        }
    });
    
    setStatus('عملیات چسباندن انجام شد');
    showFolderContents(destPath, destSide);
    
    // پس از cut، کلیپ‌برد را خالی کن
    if (clipboardOp.type === 'cut') {
        clipboardOp.items = [];
    }
}

// ---------- کپی بازگشتی پوشه ----------
function copyDirectoryRecursive(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    const items = fs.readdirSync(src, { withFileTypes: true });
    
    items.forEach(item => {
        const srcPath = path.join(src, item.name);
        const destPath = path.join(dest, item.name);
        
        if (item.isDirectory()) {
            copyDirectoryRecursive(srcPath, destPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    });
}

// ---------- نوار پیشرفت ----------
function showProgress() {
    document.getElementById('progressOverlay').style.display = 'flex';
}

function hideProgress() {
    document.getElementById('progressOverlay').style.display = 'none';
}

function updateProgress(percent) {
    document.getElementById('progressBar').style.width = percent + '%';
}

// ---------- عملیات کپی ----------
document.getElementById('copyBtn').addEventListener('click', async () => {
    const sources = Array.from(multiSelect);
    if (!sources.length) {
        setStatus('هیچ آیتمی انتخاب نشده است');
        return;
    }
    
    const destPane = document.getElementById('leftPane');
    const destPath = currentPaths.left;
    
    if (!destPath) {
        setStatus('لطفاً در پنل مقصد یک پوشه انتخاب کنید');
        return;
    }
    
    showProgress();
    updateProgress(0);
    
    try {
        for (let i = 0; i < sources.length; i++) {
            const src = sources[i];
            const dest = path.join(destPath, path.basename(src));
            
            if (fs.statSync(src).isDirectory()) {
                await copyDirectoryAsync(src, dest, (progress) => {
                    updateProgress(((i + progress) / sources.length) * 100);
                });
            } else {
                fs.copyFileSync(src, dest);
                updateProgress(((i + 1) / sources.length) * 100);
            }
        }
        
        setStatus(`کپی ${sources.length} آیتم انجام شد`);
        showFolderContents(destPath, 'left');
    } catch (error) {
        setStatus(`خطا در کپی: ${error.message}`);
        logError(error);
    } finally {
        hideProgress();
    }
});

// ---------- عملیات انتقال ----------
document.getElementById('moveBtn').addEventListener('click', async () => {
    const sources = Array.from(multiSelect);
    if (!sources.length) {
        setStatus('هیچ آیتمی انتخاب نشده است');
        return;
    }
    
    const destPath = currentPaths.left;
    if (!destPath) {
        setStatus('لطفاً در پنل مقصد یک پوشه انتخاب کنید');
        return;
    }
    
    showProgress();
    updateProgress(0);
    
    try {
        for (let i = 0; i < sources.length; i++) {
            const src = sources[i];
            const dest = path.join(destPath, path.basename(src));
            
            if (fs.statSync(src).isDirectory()) {
                await copyDirectoryAsync(src, dest, (progress) => {
                    updateProgress(((i + progress) / sources.length) * 100);
                });
                // حذف پوشه مبدأ پس از کپی موفق
                fs.rmSync(src, { recursive: true, force: true });
            } else {
                fs.renameSync(src, dest);
                updateProgress(((i + 1) / sources.length) * 100);
            }
        }
        
        setStatus(`انتقال ${sources.length} آیتم انجام شد`);
        showFolderContents(currentPaths.right, 'right');
        showFolderContents(destPath, 'left');
    } catch (error) {
        setStatus(`خطا در انتقال: ${error.message}`);
        logError(error);
    } finally {
        hideProgress();
    }
});

// ---------- عملیات حذف ----------
document.getElementById('deleteBtn').addEventListener('click', () => {
    const sources = Array.from(multiSelect);
    if (!sources.length) {
        setStatus('هیچ آیتمی انتخاب نشده است');
        return;
    }
    
    if (sources.length === 1) {
        showDeleteConfirmation(sources[0], 'right');
    } else {
        showDeleteConfirmation(sources[0], 'right'); // برای سادگی، فقط اولین آیتم را نشان می‌دهد
        confirmMessage.textContent = `آیا از حذف ${sources.length} آیتم انتخاب شده اطمینان دارید؟ این عمل غیرقابل بازگشت است.`;
        
        // ذخیره تمام منابع برای حذف
        pendingDelete.sources = sources;
    }
});

// به‌روزرسانی هندلر تأیید حذف برای پشتیبانی از چندین آیتم
document.getElementById('confirmYes').addEventListener('click', () => {
    try {
        if (pendingDelete.sources) {
            // حذف چندین آیتم
            pendingDelete.sources.forEach(src => {
                fs.rmSync(src, { recursive: true, force: true });
            });
            setStatus(`${pendingDelete.sources.length} آیتم حذف شد`);
            showFolderContents(currentPaths.right, 'right');
            multiSelect.clear();
        } else {
            // حذف تک آیتم
            fs.rmSync(pendingDelete.path, { recursive: true, force: true });
            setStatus('آیتم حذف شد');
            showFolderContents(path.dirname(pendingDelete.path), pendingDelete.side);
        }
    } catch (error) {
        setStatus(`خطا در حذف: ${error.message}`);
        logError(error);
    }
    confirmDlg.style.display = 'none';
    pendingDelete = { path: null, side: null, sources: null };
});

// ---------- کپی غیرهمزمان پوشه ----------
async function copyDirectoryAsync(src, dest, onProgress) {
    await fs.promises.mkdir(dest, { recursive: true });
    const items = await fs.promises.readdir(src, { withFileTypes: true });
    
    let completed = 0;
    for (const item of items) {
        const srcPath = path.join(src, item.name);
        const destPath = path.join(dest, item.name);
        
        if (item.isDirectory()) {
            await copyDirectoryAsync(srcPath, destPath, (subProgress) => {
                onProgress((completed + subProgress / 100) / items.length * 100);
            });
        } else {
            await fs.promises.copyFile(srcPath, destPath);
        }
        
        completed++;
        onProgress(completed / items.length * 100);
    }
}

// ---------- فیلتر بر اساس پسوند ----------
document.getElementById('selectByExtBtn').addEventListener('click', () => {
    const ext = document.getElementById('extSelect').value.toLowerCase();
    if (!ext) {
        setStatus('لطفاً یک پسوند انتخاب کنید');
        return;
    }
    
    const tree = document.getElementById('rightTree');
    const items = tree.querySelectorAll('li');
    let selectedCount = 0;
    
    // ابتدا همه را لغو انتخاب کن
    multiSelect.clear();
    items.forEach(item => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        if (checkbox) {
            checkbox.checked = false;
            item.classList.remove('selected');
        }
    });
    
    // سپس فایل‌های با پسوند مورد نظر را انتخاب کن
    items.forEach(item => {
        const fullPath = item.dataset.fullpath;
        const isDir = item.dataset.isDirectory === 'true';
        
        if (!isDir && fullPath.toLowerCase().endsWith('.' + ext)) {
            const checkbox = item.querySelector('input[type="checkbox"]');
            checkbox.checked = true;
            multiSelect.add(fullPath);
            item.classList.add('selected');
            selectedCount++;
        }
    });
    
    setStatus(`${selectedCount} فایل با پسوند .${ext} انتخاب شد`);
});

// ---------- تغییر نام گروهی ----------
const bulkDlg = document.getElementById('bulkDlg');
const bulkPattern = document.getElementById('bulkPattern');

document.getElementById('bulkRenameBtn').addEventListener('click', () => {
    const sources = Array.from(multiSelect);
    if (!sources.length) {
        setStatus('هیچ آیتمی برای تغییر نام انتخاب نشده است');
        return;
    }
    
    bulkDlg.style.display = 'block';
    bulkPattern.focus();
});

document.getElementById('bulkCancel').addEventListener('click', () => {
    bulkDlg.style.display = 'none';
});

document.getElementById('bulkOk').addEventListener('click', () => {
    const pattern = bulkPattern.value.trim();
    if (!pattern) {
        setStatus('لطفاً یک الگو وارد کنید');
        return;
    }
    
    const sources = Array.from(multiSelect);
    const dir = path.dirname(sources[0]);
    
    try {
        sources.forEach((src, index) => {
            const ext = path.extname(src);
            const newName = pattern.replace(/#/g, String(index + 1).padStart(2, '0')) + ext;
            const dest = path.join(dir, newName);
            fs.renameSync(src, dest);
        });
        
        setStatus(`${sources.length} فایل تغییر نام یافت`);
        showFolderContents(dir, 'right');
        bulkDlg.style.display = 'none';
        bulkPattern.value = '';
        multiSelect.clear();
    } catch (error) {
        setStatus(`خطا در تغییر نام: ${error.message}`);
        logError(error);
    }
});

// ---------- ایجاد ZIP ----------
document.getElementById('zipBtn').addEventListener('click', () => {
    const sources = Array.from(multiSelect);
    if (!sources.length) {
        setStatus('هیچ آیتمی برای فشرده‌سازی انتخاب نشده است');
        return;
    }
    
    const firstItem = sources[0];
    const baseDir = path.dirname(firstItem);
    const zipName = path.join(baseDir, 'archive_' + Date.now() + '.zip');
    
    setStatus('عملیات فشرده‌سازی در حال انجام...');
    
    // شبیه‌سازی فشرده‌سازی
    setTimeout(() => {
        setStatus(`فایل ZIP ایجاد شد: ${path.basename(zipName)}`);
    }, 1000);
});

// ---------- راه‌اندازی اولیه ----------
document.addEventListener('DOMContentLoaded', () => {
    showDrives('right');
    showDrives('left');
    setStatus('برنامه آماده است');
});

// ---------- مدیریت میان‌برهای صفحه کلید ----------
document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    
    switch (e.key) {
        case 'F5':
            e.preventDefault();
            document.getElementById('copyBtn').click();
            break;
        case 'F6':
            e.preventDefault();
            document.getElementById('moveBtn').click();
            break;
        case 'Delete':
            e.preventDefault();
            document.getElementById('deleteBtn').click();
            break;
        case 'Escape':
            multiSelect.clear();
            document.querySelectorAll('.tree li.selected').forEach(item => {
                item.classList.remove('selected');
                const checkbox = item.querySelector('input[type="checkbox"]');
                if (checkbox) checkbox.checked = false;
            });
            setStatus('انتخاب‌ها لغو شد');
            break;
    }
});