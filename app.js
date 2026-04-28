document.addEventListener('DOMContentLoaded', () => {
    // --- State Management ---
    let allData = [];
    let filteredData = [];
    let headers = [];
    let wildcardSelections = {};
    let currentSort = { column: null, direction: 'asc' };

    // https://snakemake.readthedocs.io/en/stable/snakefiles/rules.html#benchmark-rules
    // https://ps.r-lib.org/reference/ps_memory_info.html
    const headerTooltips = {
        'filename': 'Benchmark file',
        's': 'Wall clock time',
        'h:m:s': 'Wall clock time (in hour:minutes:seconds)',
        'max_rss': 'Max Resident Set Size (RSS) memory usage. This is the non-swapped physical memory a process has used.',
        'max_vms': 'Max Virtual Memory Size (VMS) memory usage. This is the total amount of virtual memory used by the process.',
        'max_uss': 'Max Unique Set Size (USS) memory usage. This is the memory which is unique to a process and is not shared with any other process.',
        'max_pss': 'Max Proportional Set Size (PSS) memory usage. This is the amount of memory shared with other processes, accounted in a way that the amount is divided evenly between the processes that share it. I.e. if a process has 10 MBs all to itself and 10 MBs shared with another process its PSS will be 15 MBs.',
        'io_in': 'I/O read (in bytes)',
        'io_out': 'I/O written (in bytes)',
        'mean_load': 'CPU load = CPU time (cpu_usage) divided by wall clock time (s)',
        'cpu_time': 'CPU time user+system',
        'jobid': 'Internal job ID',
        'rule_name': 'Rule name',
        'wildcards': 'Job wildcards',
        'params': 'Job parameters',
        'threads': 'Number of threads requested for this job',
        'cpu_usage': 'Total CPU load',
        'resources': 'Resources requested for this job',
        'input_size_mb': 'Size of input files (MiB)',
    };

    // --- Configuration ---
    function formatTime(seconds) {
        if (typeof seconds !== 'number' || isNaN(seconds)) return seconds;
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;
        let parts = [];
        if (h > 0) parts.push(h + 'h');
        if (m > 0) parts.push(m + 'm');
        if (s > 0 || parts.length === 0) {
            if (parts.length === 0) {
                parts.push((Number.isInteger(s) ? s : s.toFixed(1)) + 's');
            } else {
                parts.push(Math.floor(s) + 's');
            }
        }
        return parts.join(' ');
    }

    function formatMemory(mb) {
        if (typeof mb !== 'number' || isNaN(mb)) return mb;
        if (mb >= 1024) {
            return (mb / 1024).toFixed(1) + ' GB';
        }
        return mb.toFixed(1) + ' MB';
    }

    const columnConfig = {
        's': { label: 'time', formatter: formatTime },
        'cpu_time': { formatter: formatTime },
        'max_rss': { formatter: formatMemory },
        'max_vms': { formatter: formatMemory },
        'max_uss': { formatter: formatMemory },
        'max_pss': { formatter: formatMemory },
        'input_size_mb': { formatter: formatMemory }
    };

    // --- DOM Elements ---
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('file-input');
    const dashboard = document.getElementById('dashboard');
    const tableHeadRow = document.getElementById('table-head-row');
    const tableBody = document.getElementById('table-body');
    const rowCountSpan = document.getElementById('row-count');
    const wildcardSelectorsArea = document.getElementById('wildcard-selectors');
    const wildcardFiltersContainer = document.getElementById('wildcards');
    const loadExampleLink = document.getElementById('load-example');

    // --- Event Listeners ---
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('dragover');
    });

    dropZone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleFiles(e.dataTransfer.files);
        }
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFiles(e.target.files);
        }
    });

    loadExampleLink.addEventListener('click', (e) => {
        e.preventDefault();
        loadExamples();
    });

    applyFilters();


    // --- Helpers ---
    function parsePythonDict(str) {
        if (!str || str === '-') return {};
        try {
            // Replace single quotes with double quotes for JSON parsing
            // Be careful not to replace quotes inside values if they exist, 
            // but for simple wildcards this is generally safe.
            const jsonStr = str.replace(/'/g, '"');
            return JSON.parse(jsonStr);
        } catch (e) {
            return {};
        }
    }

    async function handleFiles(files) {
        const results = await Promise.all(Array.from(files).map(async file => ({
            fileName: file.name,
            content: await file.text()
        })));
        processFileResults(results);
    }

    async function loadExamples() {
        const exampleFiles = [
            "align_and_extract_N450.txt", "align_genome.txt", "ancestral_N450.txt", "ancestral_genome.txt",
            "colors.txt", "export_N450.txt", "export_genome.txt", "merge_metadata.txt",
            "merge_sequences.txt", "refine_N450.txt", "refine_genome.txt", "subsample_N450.txt",
            "subsample_genome.txt", "tip_frequencies_N450.txt", "tip_frequencies_genome.txt",
            "traits_genome.txt", "translate_N450.txt", "translate_genome.txt", "tree_N450.txt", "tree_genome.txt"
        ];

        const results = await Promise.all(exampleFiles.map(async (fileName) => {
            const response = await fetch(`example-benchmarks/${fileName}`);
            const content = await response.text();
            return { fileName, content };
        }));
        processFileResults(results);
    }

    function processFileResults(results) {
        allData = [];
        let parsedHeaders = new Set();

        results.forEach(({ fileName, content }) => {
            const lines = content.trim().split('\n');
            if (lines.length < 2) return;

            const currentHeaders = lines[0].split('\t').map(h => h.trim());
            currentHeaders.forEach(h => parsedHeaders.add(h));

            for (let j = 1; j < lines.length; j++) {
                if (lines[j].trim() === '') continue;
                const rowValues = lines[j].split('\t');
                const rowObj = { filename: fileName };

                currentHeaders.forEach((header, index) => {
                    let val = rowValues[index] !== undefined ? rowValues[index].trim() : '';
                    if (val !== '' && !isNaN(val)) {
                        rowObj[header] = parseFloat(val);
                    } else {
                        rowObj[header] = val;
                    }

                    if (header === 'wildcards') {
                        rowObj._wildcards = parsePythonDict(val);
                    }
                });

                allData.push(rowObj);
            }
        });

        headers = ['filename', ...Array.from(parsedHeaders).filter(h => h !== 'h:m:s')];

        updateWildcardFilters();
        applyFilters();
        renderDashboard();
    }

    // --- Filtering Logic ---
    function updateWildcardFilters() {
        wildcardSelectorsArea.innerHTML = '';
        wildcardSelections = {};

        const allKeys = new Set();
        allData.forEach(row => {
            if (row._wildcards) {
                Object.keys(row._wildcards).forEach(k => allKeys.add(k));
            }
        });

        if (allKeys.size === 0) {
            wildcardFiltersContainer.classList.add('hidden');
            return;
        }

        wildcardFiltersContainer.classList.remove('hidden');

        allKeys.forEach(key => {
            const values = new Set();
            allData.forEach(row => {
                if (row._wildcards && row._wildcards[key] !== undefined) {
                    values.add(row._wildcards[key]);
                }
            });

            const sortedValues = Array.from(values).sort();
            wildcardSelections[key] = new Set(sortedValues);

            const filterItem = document.createElement('div');
            filterItem.className = 'filter-item';
            filterItem.setAttribute('data-key', key);

            const label = document.createElement('label');
            label.textContent = key;
            filterItem.appendChild(label);

            const checkboxList = document.createElement('div');
            checkboxList.className = 'checkbox-list';

            sortedValues.forEach(v => {
                const item = document.createElement('label');
                item.className = 'checkbox-item';
                item.style.fontWeight = 'normal';

                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.value = v;
                cb.checked = true;

                cb.addEventListener('change', (e) => {
                    if (e.target.checked) {
                        wildcardSelections[key].add(v);
                    } else {
                        wildcardSelections[key].delete(v);
                    }
                    applyFilters();
                });

                item.appendChild(cb);
                item.appendChild(document.createTextNode(v));
                checkboxList.appendChild(item);
            });

            filterItem.appendChild(checkboxList);
            wildcardSelectorsArea.appendChild(filterItem);
        });
    }

    function applyFilters() {
        filteredData = allData.filter(row => {
            for (let key in wildcardSelections) {
                const rowVal = row._wildcards ? row._wildcards[key] : undefined;
                if (rowVal !== undefined && !wildcardSelections[key].has(rowVal)) {
                    return false;
                }
            }
            return true;
        });
        updateDashboardData();
    }

    function handleSort(column) {
        if (currentSort.column === column) {
            currentSort.direction = currentSort.direction === 'asc' ? 'desc' : 'asc';
        } else {
            currentSort.column = column;
            // Check if column is numeric to determine initial sort direction
            const isQuantitative = allData.some(row => typeof row[column] === 'number') && column !== 'jobid';
            currentSort.direction = isQuantitative ? 'desc' : 'asc';
        }
        renderDashboard(); // Re-render headers to update icons
        updateDashboardData();
    }

    // --- UI Rendering ---
    function renderDashboard() {
        dropZone.style.display = 'none';
        dashboard.classList.remove('hidden');

        tableHeadRow.innerHTML = '';
        headers.forEach((header, index) => {
            const th = document.createElement('th');
            const container = document.createElement('div');
            container.className = 'header-container';

            // Use configured label if available
            container.textContent = columnConfig[header]?.label || header;

            // Check if column is sortable: filename or any numeric column (except jobid)
            const isQuantitative = allData.some(row => typeof row[header] === 'number') && header !== 'jobid';
            const isSortable = header === 'filename' || isQuantitative;

            if (isSortable) {
                th.classList.add('sortable');
                const sortIcon = document.createElement('span');
                sortIcon.className = 'sort-icon';
                sortIcon.textContent = ' ↕';
                if (currentSort.column === header) {
                    sortIcon.textContent = currentSort.direction === 'asc' ? ' ▴' : ' ▾';
                    sortIcon.style.opacity = '1';
                }
                container.appendChild(sortIcon);
                th.addEventListener('click', () => handleSort(header));
            }

            if (headerTooltips[header]) {
                const icon = document.createElement('span');
                icon.className = 'info-icon';
                icon.textContent = ' ⓘ';
                const tooltip = document.createElement('div');
                tooltip.className = 'tooltip-box';
                if (index === 0) tooltip.classList.add('left-align');
                tooltip.textContent = headerTooltips[header];
                icon.appendChild(tooltip);
                container.appendChild(icon);
            }

            th.appendChild(container);
            tableHeadRow.appendChild(th);
        });
    }

    function updateDashboardData() {
        // Sort data if a column is selected
        if (currentSort.column) {
            filteredData.sort((a, b) => {
                let valA = a[currentSort.column];
                let valB = b[currentSort.column];

                // Handle undefined/null
                if (valA === undefined) valA = '';
                if (valB === undefined) valB = '';

                if (typeof valA === 'number' && typeof valB === 'number') {
                    return currentSort.direction === 'asc' ? valA - valB : valB - valA;
                } else {
                    return currentSort.direction === 'asc'
                        ? String(valA).localeCompare(String(valB))
                        : String(valB).localeCompare(String(valA));
                }
            });
        }

        const colStats = {};
        headers.forEach(header => {
            const values = filteredData
                .map(row => row[header])
                .filter(val => typeof val === 'number');
            if (values.length > 0) {
                colStats[header] = {
                    min: Math.min(...values),
                    max: Math.max(...values)
                };
            }
        });

        tableBody.innerHTML = '';
        filteredData.forEach(row => {
            const tr = document.createElement('tr');
            headers.forEach(header => {
                const td = document.createElement('td');
                const rawVal = row[header];
                let displayVal = rawVal;

                if (displayVal === undefined || displayVal === null) {
                    displayVal = '-';
                } else if (columnConfig[header]?.formatter && typeof rawVal === 'number') {
                    displayVal = columnConfig[header].formatter(rawVal);
                } else if (typeof displayVal === 'number') {
                    displayVal = Number.isInteger(displayVal) ? displayVal : displayVal.toFixed(3);
                }

                if (typeof displayVal === 'string' && displayVal.length > 50) {
                    td.title = displayVal;
                    td.textContent = displayVal.substring(0, 47) + '...';
                } else {
                    td.textContent = displayVal;
                }

                if (typeof rawVal === 'number' && colStats[header] && header !== 'jobid') {
                    const { min, max } = colStats[header];
                    const range = max - min;
                    const percent = range === 0 ? 0 : ((rawVal - min) / range) * 100;
                    td.style.backgroundImage = `linear-gradient(to right, rgba(0,0,0,0.1) ${percent}%, transparent ${percent}%)`;
                    td.style.backgroundRepeat = 'no-repeat';
                }

                tr.appendChild(td);
            });
            tableBody.appendChild(tr);
        });

        rowCountSpan.textContent = `n=${filteredData.length}`;
    }
});
