const API_KEY = 'AIzaSyDVwnKN-FVfYSJzl39qraGTjuoQDV5e538';
const CACHE_TTL = 3600000; // 1 hour in milliseconds

const app = {
    // channels is now an array of objects: {id, title, avatar, uploadsId}
    channels: [],
    playlists: JSON.parse(localStorage.getItem('tubecurate_playlists')) || [],
    watchLater: JSON.parse(localStorage.getItem('tubecurate_watch_later')) || [],
    videos: [],
    currentViewChannel: null,
    currentWatchVideo: null,
    
    init() {
        // Migration from old string array to new object array format
        let savedChannels = JSON.parse(localStorage.getItem('tubecurate_channels')) || [];
        if (savedChannels.length > 0 && typeof savedChannels[0] === 'string') {
            savedChannels = []; // Reset old fake data
            localStorage.setItem('tubecurate_channels', JSON.stringify([]));
        }
        this.channels = savedChannels;

        this.renderChannels();
        this.renderPlaylists();
        this.renderWatchLater();
        if (this.channels.length > 0) {
            this.fetchVideos();
        }
    },

    switchTab(tabId) {
        document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
        const navBtn = document.getElementById(`nav-${tabId}`);
        if(navBtn) navBtn.classList.add('active');

        document.querySelectorAll('.view').forEach(view => view.classList.remove('active'));
        
        const viewEl = document.getElementById(`view-${tabId}`);
        if(viewEl) viewEl.classList.add('active');

        if (tabId === 'feed' && this.channels.length > 0) {
            this.fetchVideos();
        }
        
        // Pause iframe video if navigating away from watch view
        if(tabId !== 'watch') {
            const iframe = document.getElementById('watch-iframe');
            if(iframe) iframe.src = '';
        }
    },

    // --- Core API Helpers ---
    async getChannelDetails(channelIdOrHandle, isHandle = false) {
        const queryParam = isHandle ? `forHandle=${channelIdOrHandle}` : `id=${channelIdOrHandle}`;
        const url = `https://youtube.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics,brandingSettings&${queryParam}&key=${API_KEY}`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.items && data.items.length > 0) {
            return data.items[0];
        }
        return null;
    },

    async getPlaylistVideos(playlistId, maxResults = 15) {
        const url = `https://youtube.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${playlistId}&maxResults=${maxResults}&key=${API_KEY}`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.items) {
            return data.items.map(item => ({
                id: item.snippet.resourceId.videoId,
                title: item.snippet.title,
                channel: item.snippet.videoOwnerChannelTitle || item.snippet.channelTitle,
                channelId: item.snippet.channelId,
                thumbnail: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.default?.url,
                publishedAt: new Date(item.snippet.publishedAt).toLocaleDateString()
            })).filter(v => v.title !== 'Private video' && v.title !== 'Deleted video');
        }
        return [];
    },

    // --- Feed Logic (Quota Saver) ---
    async fetchVideos() {
        const feedContainer = document.getElementById('feed-container');
        const emptyState = document.querySelector('#view-feed .empty-state');
        const notificationEl = document.getElementById('feed-notification');
        const notificationText = document.getElementById('feed-notification-text');
        const homeBadge = document.getElementById('nav-home-badge');
        
        if (this.channels.length === 0) {
            emptyState.style.display = 'flex';
            feedContainer.style.display = 'none';
            notificationEl.style.display = 'none';
            homeBadge.style.display = 'none';
            return;
        }

        // Check Cache
        const cachedStr = localStorage.getItem('tubecurate_feed_cache');
        if (cachedStr) {
            const cacheData = JSON.parse(cachedStr);
            if (Date.now() - cacheData.timestamp < CACHE_TTL) {
                console.log("Loading feed from cache...");
                this.videos = cacheData.videos;
                this.renderFeed('feed-container', this.videos, false);
                emptyState.style.display = 'none';
                return; // Exit early!
            }
        }

        emptyState.style.display = 'none';
        feedContainer.style.display = 'flex';
        feedContainer.innerHTML = '<p class="text-secondary view-padding">Fetching latest videos from YouTube...</p>';

        try {
            let allVideos = [];
            // Fetch videos from each channel's uploads playlist (Cost: 1 unit per channel)
            for (const ch of this.channels) {
                if(ch.uploadsId) {
                    const chVideos = await this.getPlaylistVideos(ch.uploadsId, 5); // get top 5
                    // Attach channel avatar to video for UI
                    chVideos.forEach(v => v.channelAvatar = ch.avatar);
                    allVideos = allVideos.concat(chVideos);
                }
            }

            // Sort by newest first
            allVideos.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
            this.videos = allVideos;

            // Save to cache
            localStorage.setItem('tubecurate_feed_cache', JSON.stringify({
                timestamp: Date.now(),
                videos: this.videos
            }));

            this.renderFeed('feed-container', this.videos, false);
            
            if(this.videos.length > 0) {
                notificationEl.style.display = 'flex';
                notificationText.textContent = `Feed updated with ${this.videos.length} videos!`;
                homeBadge.textContent = this.videos.length;
                homeBadge.style.display = 'block';
            }

        } catch (error) {
            console.error("Failed to fetch videos:", error);
            feedContainer.innerHTML = '<p class="text-secondary view-padding">Failed to load feed. Check API quota or internet connection.</p>';
        }
    },

    renderFeed(containerId, videoList, isWatchLaterView = false) {
        const container = document.getElementById(containerId);
        container.style.display = 'flex';
        container.innerHTML = '';

        if(videoList.length === 0) {
            container.innerHTML = '<p class="text-secondary view-padding">No videos found.</p>';
            return;
        }

        videoList.forEach(video => {
            const card = document.createElement('div');
            card.className = 'video-card';
            
            const videoJson = encodeURIComponent(JSON.stringify(video));

            const actionButton = isWatchLaterView 
                ? `<button class="icon-btn" onclick="app.removeFromWatchLater('${video.id}')" title="Remove"><i data-lucide="trash-2"></i></button>`
                : `<button class="icon-btn" onclick="app.saveToWatchLater(decodeURIComponent('${videoJson}'), this, event)" title="Save to Watch Later"><i data-lucide="bookmark-plus"></i></button>`;

            const avatarUrl = video.channelAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(video.channel)}&background=3ea6ff&color=fff`;

            card.innerHTML = `
                <div class="video-thumbnail-container" onclick="app.playVideo(decodeURIComponent('${videoJson}'))">
                    <img src="${video.thumbnail}" class="video-thumbnail" alt="Thumbnail">
                </div>
                <div class="video-info">
                    <div class="channel-avatar" style="cursor:pointer; background-image: url('${avatarUrl}');" onclick="app.openChannelView('${video.channelId}')"></div>
                    <div class="video-text">
                        <h3 class="video-title" onclick="app.playVideo(decodeURIComponent('${videoJson}'))">${video.title}</h3>
                        <div class="video-meta">
                            <span class="channel-link" style="cursor:pointer;" onclick="app.openChannelView('${video.channelId}')">${video.channel}</span>
                            <span>•</span>
                            <span>${video.publishedAt}</span>
                        </div>
                    </div>
                    <div class="video-actions">
                        ${actionButton}
                    </div>
                </div>
            `;
            container.appendChild(card);
        });
        
        if(window.lucide) window.lucide.createIcons();
    },

    // --- Watch View Logic ---
    async playVideo(videoJsonStr) {
        const video = JSON.parse(videoJsonStr);
        this.currentWatchVideo = video;
        
        document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
        document.querySelectorAll('.view').forEach(view => view.classList.remove('active'));
        document.getElementById('view-watch').classList.add('active');
        
        document.getElementById('watch-title').textContent = video.title;
        document.getElementById('watch-channel-name').textContent = video.channel;
        
        const avatarUrl = video.channelAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(video.channel)}&background=3ea6ff&color=fff`;
        document.getElementById('watch-avatar').src = avatarUrl;
        
        // Real YouTube Iframe
        document.getElementById('watch-iframe').src = `https://www.youtube.com/embed/${video.id}?autoplay=1`;
        
        // Update Subscribe button state
        const subBtn = document.getElementById('watch-subscribe-btn');
        if (this.channels.some(c => c.id === video.channelId)) {
            subBtn.textContent = 'Subscribed';
            subBtn.style.background = 'var(--nav-border)';
            subBtn.style.color = 'var(--text-secondary)';
        } else {
            subBtn.textContent = 'Subscribe';
            subBtn.style.background = 'var(--text-primary)';
            subBtn.style.color = 'var(--bg-color)';
        }

        // Fetch comments (Cost: 1 unit)
        this.fetchComments(video.id);
    },

    async fetchComments(videoId) {
        const commentsContainer = document.getElementById('comments-container');
        commentsContainer.innerHTML = '<p class="text-secondary">Loading comments...</p>';
        document.getElementById('watch-comment-count').textContent = '(...)';

        try {
            const url = `https://youtube.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${videoId}&maxResults=10&key=${API_KEY}`;
            const res = await fetch(url);
            const data = await res.json();
            
            if(data.error && data.error.errors[0].reason === 'commentsDisabled') {
                commentsContainer.innerHTML = '<p class="text-secondary">Comments are disabled for this video.</p>';
                document.getElementById('watch-comment-count').textContent = '(0)';
                return;
            }

            if(data.items) {
                document.getElementById('watch-comment-count').textContent = '';
                commentsContainer.innerHTML = '';
                data.items.forEach(item => {
                    const topLevel = item.snippet.topLevelComment.snippet;
                    const el = document.createElement('div');
                    el.className = 'comment-item';
                    el.innerHTML = `
                        <img src="${topLevel.authorProfileImageUrl}" alt="user">
                        <div class="comment-content">
                            <div class="comment-author">${topLevel.authorDisplayName} <span>${new Date(topLevel.publishedAt).toLocaleDateString()}</span></div>
                            <div class="comment-text">${topLevel.textDisplay}</div>
                            <div class="comment-actions">
                                <i data-lucide="thumbs-up"></i> ${topLevel.likeCount || 0}
                                <i data-lucide="thumbs-down"></i>
                            </div>
                        </div>
                    `;
                    commentsContainer.appendChild(el);
                });
                if(window.lucide) window.lucide.createIcons();
            } else {
                commentsContainer.innerHTML = '<p class="text-secondary">No comments found.</p>';
            }
        } catch (error) {
            commentsContainer.innerHTML = '<p class="text-secondary">Failed to load comments.</p>';
        }
    },
    
    saveCurrentVideo() {
        if(!this.currentWatchVideo) return;
        const btn = document.getElementById('watch-save-btn');
        this.saveToWatchLater(JSON.stringify(this.currentWatchVideo), btn, null);
    },
    
    toggleWatchSubscription() {
        if(!this.currentWatchVideo) return;
        // Mock a channel object for subscribing
        const mockCh = {
            id: this.currentWatchVideo.channelId,
            title: this.currentWatchVideo.channel,
            avatar: this.currentWatchVideo.channelAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(this.currentWatchVideo.channel)}`
        };
        this.currentViewChannel = mockCh;
        this.toggleChannelSubscription();
        
        // Sync button in watch view
        const subBtn = document.getElementById('watch-subscribe-btn');
        if (this.channels.some(c => c.id === mockCh.id)) {
            subBtn.textContent = 'Subscribed';
            subBtn.style.background = 'var(--nav-border)';
            subBtn.style.color = 'var(--text-secondary)';
        } else {
            subBtn.textContent = 'Subscribe';
            subBtn.style.background = 'var(--text-primary)';
            subBtn.style.color = 'var(--bg-color)';
        }
    },
    
    openChannelFromWatch() {
        if(!this.currentWatchVideo) return;
        this.openChannelView(this.currentWatchVideo.channelId);
    },

    // --- In-App Channel View ---
    async openChannelView(channelId) {
        this.switchTab('channel');
        this.switchChannelTab('home');

        const homeContainer = document.getElementById('channel-home-container');
        const videosContainer = document.getElementById('channel-videos-container');
        const playlistsContainer = document.getElementById('channel-playlists-container');

        homeContainer.innerHTML = '<p class="view-padding text-secondary">Loading...</p>';
        videosContainer.innerHTML = '';
        playlistsContainer.innerHTML = '';

        try {
            // Fetch channel info
            const channelInfo = await this.getChannelDetails(channelId);
            if(!channelInfo) throw new Error("Channel not found");

            this.currentViewChannel = {
                id: channelId,
                title: channelInfo.snippet.title,
                avatar: channelInfo.snippet.thumbnails?.high?.url || '',
                uploadsId: channelInfo.contentDetails.relatedPlaylists.uploads
            };

            document.getElementById('current-channel-title').textContent = channelInfo.snippet.title;
            document.getElementById('channel-banner-img').src = channelInfo.brandingSettings?.image?.bannerExternalUrl || `https://picsum.photos/seed/${channelId}/1200/300`;
            document.getElementById('channel-page-avatar').src = channelInfo.snippet.thumbnails?.high?.url;
            
            const subCount = parseInt(channelInfo.statistics.subscriberCount).toLocaleString();
            document.getElementById('channel-subscriber-count').textContent = `${subCount} subscribers`;

            // Update Subscribe Button
            const subBtn = document.getElementById('channel-subscribe-btn');
            if (this.channels.some(c => c.id === channelId)) {
                subBtn.textContent = 'Subscribed';
                subBtn.style.background = 'var(--nav-border)';
                subBtn.style.color = 'var(--text-secondary)';
            } else {
                subBtn.textContent = 'Subscribe';
                subBtn.style.background = 'var(--text-primary)';
                subBtn.style.color = 'var(--bg-color)';
            }

            // Fetch Uploads
            const uploads = await this.getPlaylistVideos(this.currentViewChannel.uploadsId, 15);
            uploads.forEach(v => v.channelAvatar = this.currentViewChannel.avatar); // Inject avatar
            
            this.renderFeed('channel-home-container', uploads.slice(0,3), false);
            this.renderFeed('channel-videos-container', uploads, false);

            // Fetch Playlists (Cost: 1 unit)
            const plUrl = `https://youtube.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&channelId=${channelId}&maxResults=10&key=${API_KEY}`;
            const plRes = await fetch(plUrl);
            const plData = await plRes.json();
            
            if(plData.items && plData.items.length > 0) {
                plData.items.forEach(pl => {
                    const item = document.createElement('div');
                    item.className = 'search-item type-playlist';
                    const plId = pl.id;
                    const plTitle = pl.snippet.title;
                    const isSaved = this.playlists.some(p => p.id === plId);

                    item.innerHTML = `
                        <img src="${pl.snippet.thumbnails?.medium?.url || pl.snippet.thumbnails?.default?.url}" alt="playlist" style="cursor:pointer;" onclick="app.openPlaylist({id: '${plId}', title: '${plTitle.replace(/'/g, "\\'")}'})">
                        <div class="search-info" style="cursor:pointer;" onclick="app.openPlaylist({id: '${plId}', title: '${plTitle.replace(/'/g, "\\'")}'})">
                            <span class="search-title">${plTitle}</span>
                            <span class="search-meta">Playlist • ${pl.contentDetails.itemCount} videos</span>
                        </div>
                        <button class="add-btn" ${isSaved ? 'disabled' : ''} 
                            onclick="app.addSinglePlaylist('${plId}', '${plTitle.replace(/'/g, "\\'")}', this, event)">
                            ${isSaved ? 'Saved' : 'Add'}
                        </button>
                    `;
                    playlistsContainer.appendChild(item);
                });
            } else {
                playlistsContainer.innerHTML = '<p class="text-secondary">No playlists found.</p>';
            }

        } catch (error) {
            console.error(error);
            homeContainer.innerHTML = '<p class="view-padding text-secondary">Failed to load channel details.</p>';
        }
    },

    switchChannelTab(tabId) {
        document.querySelectorAll('.channel-nav-btn').forEach(btn => btn.classList.remove('active'));
        const activeBtn = document.getElementById(`c-nav-${tabId}`);
        if(activeBtn) activeBtn.classList.add('active');

        document.querySelectorAll('.channel-inner-view').forEach(view => view.classList.remove('active'));
        const activeView = document.getElementById(`c-view-${tabId}`);
        if(activeView) activeView.classList.add('active');
    },

    toggleChannelSubscription() {
        if(!this.currentViewChannel) return;
        const ch = this.currentViewChannel;
        const subBtn = document.getElementById('channel-subscribe-btn');

        if (this.channels.some(c => c.id === ch.id)) {
            // Unsubscribe
            this.channels = this.channels.filter(c => c.id !== ch.id);
            if(subBtn) {
                subBtn.textContent = 'Subscribe';
                subBtn.style.background = 'var(--text-primary)';
                subBtn.style.color = 'var(--bg-color)';
            }
        } else {
            // Subscribe
            this.channels.push(ch);
            if(subBtn) {
                subBtn.textContent = 'Subscribed';
                subBtn.style.background = 'var(--nav-border)';
                subBtn.style.color = 'var(--text-secondary)';
            }
        }
        
        localStorage.setItem('tubecurate_channels', JSON.stringify(this.channels));
        // Clear feed cache so new channel appears immediately
        localStorage.removeItem('tubecurate_feed_cache');
        this.renderChannels();
    },

    // --- Global Search & Topic Search (Cost: 100 units each!) ---
    async searchTopic() {
        const query = document.getElementById('topic-input').value;
        const resultsEl = document.getElementById('search-results');
        if (!query.trim()) return;
        resultsEl.innerHTML = '<p class="text-secondary">Searching...</p>';
        try {
            const url = `https://youtube.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(query)}&maxResults=5&key=${API_KEY}`;
            const res = await fetch(url);
            const data = await res.json();
            
            const channels = data.items.map(item => ({
                type: 'channel',
                id: item.id.channelId,
                title: item.snippet.channelTitle,
                description: item.snippet.description,
                avatar: item.snippet.thumbnails?.default?.url
            }));
            
            this.renderSearchResults(channels, resultsEl);
        } catch (error) {
            resultsEl.innerHTML = '<p class="text-secondary">Search failed.</p>';
        }
    },
    
    renderSearchResults(channels, resultsEl) {
        resultsEl.innerHTML = '';
        channels.forEach(ch => {
            const item = document.createElement('div');
            item.className = 'search-item type-channel';
            const isSubbed = this.channels.some(c => c.id === ch.id);
            
            // To add a channel, we need its uploadsId. We fetch it when Add is clicked.
            item.innerHTML = `
                <img src="${ch.avatar}" alt="avatar" style="cursor:pointer;" onclick="app.openChannelView('${ch.id}')">
                <div class="search-info" style="cursor:pointer;" onclick="app.openChannelView('${ch.id}')">
                    <span class="search-title">${ch.title}</span>
                    <span class="search-meta">Channel • ${ch.description.substring(0, 50)}...</span>
                </div>
                <button class="add-btn" ${isSubbed ? 'disabled' : ''} 
                    onclick="app.addChannelFromSearch('${ch.id}', this)">
                    ${isSubbed ? 'Added' : 'Add'}
                </button>
            `;
            resultsEl.appendChild(item);
        });
    },

    async addChannelFromSearch(channelId, btnEl) {
        btnEl.textContent = 'Adding...';
        btnEl.disabled = true;
        try {
            const details = await this.getChannelDetails(channelId);
            if(details) {
                const chObj = {
                    id: channelId,
                    title: details.snippet.title,
                    avatar: details.snippet.thumbnails?.default?.url,
                    uploadsId: details.contentDetails.relatedPlaylists.uploads
                };
                if (!this.channels.some(c => c.id === channelId)) {
                    this.channels.push(chObj);
                    localStorage.setItem('tubecurate_channels', JSON.stringify(this.channels));
                    localStorage.removeItem('tubecurate_feed_cache'); // Clear cache
                    this.renderChannels();
                }
                btnEl.textContent = 'Added';
            } else {
                btnEl.textContent = 'Failed';
                btnEl.disabled = false;
            }
        } catch(e) {
            btnEl.textContent = 'Failed';
            btnEl.disabled = false;
        }
    },

    async globalSearch() {
        const query = document.getElementById('global-search-input').value;
        const resultsEl = document.getElementById('global-search-results');
        
        if (!query.trim()) return;
        resultsEl.innerHTML = '<p class="text-secondary">Searching YouTube...</p>';

        try {
            const url = `https://youtube.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}&maxResults=10&key=${API_KEY}`;
            const res = await fetch(url);
            const data = await res.json();
            
            const results = data.items.filter(i => i.id.kind !== 'youtube#channel').map(item => {
                if (item.id.kind === 'youtube#video') {
                    return {
                        type: 'video',
                        id: item.id.videoId,
                        title: item.snippet.title,
                        channel: item.snippet.channelTitle,
                        channelId: item.snippet.channelId,
                        thumbnail: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.default?.url,
                        publishedAt: new Date(item.snippet.publishedAt).toLocaleDateString()
                    };
                } else if (item.id.kind === 'youtube#playlist') {
                    return {
                        type: 'playlist',
                        id: item.id.playlistId,
                        title: item.snippet.title,
                        channel: item.snippet.channelTitle,
                        thumbnail: item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.default?.url
                    };
                }
            }).filter(i => i); // Remove undefined (if channel was returned, we skip it for now to save complexity)
            
            this.renderGlobalSearchResults(results);
        } catch (error) {
            resultsEl.innerHTML = '<p class="text-secondary">Search failed.</p>';
        }
    },

    renderGlobalSearchResults(results) {
        const resultsEl = document.getElementById('global-search-results');
        resultsEl.innerHTML = '';
        
        if(results.length === 0) {
             resultsEl.innerHTML = '<p class="text-secondary">No results found.</p>';
             return;
        }

        results.forEach(res => {
            const item = document.createElement('div');
            item.className = `search-item type-${res.type}`;
            
            if (res.type === 'playlist') {
                const plTitle = res.title;
                const isSaved = this.playlists.some(p => p.id === res.id);
                item.innerHTML = `
                    <img src="${res.thumbnail}" alt="playlist" style="cursor:pointer;" onclick="app.openPlaylist({id: '${res.id}', title: '${plTitle.replace(/'/g, "\\'")}'})">
                    <div class="search-info" style="cursor:pointer;" onclick="app.openPlaylist({id: '${res.id}', title: '${plTitle.replace(/'/g, "\\'")}'})">
                        <span class="search-title">${plTitle}</span>
                        <span class="search-meta">Playlist • ${res.channel}</span>
                    </div>
                    <button class="add-btn" ${isSaved ? 'disabled' : ''} 
                        onclick="app.addSinglePlaylist('${res.id}', '${plTitle.replace(/'/g, "\\'")}', this, event)">
                        ${isSaved ? 'Saved' : 'Add'}
                    </button>
                `;
            } else if (res.type === 'video') {
                const videoJson = encodeURIComponent(JSON.stringify(res));
                item.innerHTML = `
                    <img src="${res.thumbnail}" alt="video" style="cursor:pointer;" onclick="app.playVideo(decodeURIComponent('${videoJson}'))">
                    <div class="search-info">
                        <span class="search-title" style="cursor:pointer;" onclick="app.playVideo(decodeURIComponent('${videoJson}'))">${res.title}</span>
                        <span class="search-meta" style="cursor:pointer;" onclick="app.openChannelView('${res.channelId}')">${res.channel} • ${res.publishedAt}</span>
                    </div>
                    <button class="icon-btn" style="background:var(--button-bg); border-radius:50%; padding:8px;" 
                        onclick="app.saveToWatchLater(decodeURIComponent('${videoJson}'), this, event)">
                        <i data-lucide="bookmark-plus"></i>
                    </button>
                `;
            }
            resultsEl.appendChild(item);
        });
        
        if(window.lucide) window.lucide.createIcons();
    },

    // --- Watch Later Logic ---
    saveToWatchLater(videoJsonStr, btnEl, event) {
        if(event) event.stopPropagation();
        const videoObj = JSON.parse(videoJsonStr);
        if (!this.watchLater.find(v => v.id === videoObj.id)) {
            this.watchLater.push(videoObj);
            localStorage.setItem('tubecurate_watch_later', JSON.stringify(this.watchLater));
            this.renderWatchLater();
            
            if(btnEl) {
                btnEl.innerHTML = '<i data-lucide="check" style="color:var(--accent-color)"></i>';
                if(window.lucide) window.lucide.createIcons();
            }
        }
    },

    removeFromWatchLater(videoId) {
        this.watchLater = this.watchLater.filter(v => v.id !== videoId);
        localStorage.setItem('tubecurate_watch_later', JSON.stringify(this.watchLater));
        this.renderWatchLater();
    },

    renderWatchLater() {
        const container = document.getElementById('watch-later-container');
        if (this.watchLater.length === 0) {
            container.innerHTML = '<p class="text-secondary view-padding">Your saved videos will appear here.</p>';
            return;
        }
        this.renderFeed('watch-later-container', this.watchLater, true);
    },

    // --- Playlists Logic ---
    addPlaylistLegacy() {
        // Now assumes a direct Playlist ID or URL is pasted
        const input = document.getElementById('playlist-input').value.trim();
        if (!input) return;
        
        let plId = input;
        // Basic extraction if URL
        if(input.includes('list=')) {
            plId = new URLSearchParams(input.substring(input.indexOf('?'))).get('list');
        }
        
        this.addSinglePlaylist(plId, "Custom Playlist", null, null);
        document.getElementById('playlist-input').value = '';
    },
    
    addSinglePlaylist(id, title, btnEl, event) {
        if(event) event.stopPropagation();
        if (!this.playlists.some(p => p.id === id)) {
            this.playlists.push({ id: id, title: title });
            localStorage.setItem('tubecurate_playlists', JSON.stringify(this.playlists));
            this.renderPlaylists();
            if(btnEl) {
                btnEl.textContent = 'Saved';
                btnEl.disabled = true;
            }
        }
    },

    removePlaylist(index, event) {
        event.stopPropagation();
        this.playlists.splice(index, 1);
        localStorage.setItem('tubecurate_playlists', JSON.stringify(this.playlists));
        this.renderPlaylists();
    },

    renderPlaylists() {
        const listEl = document.getElementById('saved-playlists-list');
        listEl.innerHTML = '';
        if (this.playlists.length === 0) {
            listEl.innerHTML = '<p class="text-secondary" style="padding-top:1rem;">No playlists saved yet.</p>';
            return;
        }
        this.playlists.forEach((pl, index) => {
            const item = document.createElement('div');
            item.className = 'channel-item';
            item.onclick = () => this.openPlaylist(pl);
            item.innerHTML = `
                <span>${pl.title}</span>
                <button class="icon-btn" onclick="app.removePlaylist(${index}, event)"><i data-lucide="trash-2"></i></button>
            `;
            listEl.appendChild(item);
        });
        if(window.lucide) window.lucide.createIcons();
    },

    async openPlaylist(playlist) {
        this.switchTab('playlist-watch');
        document.getElementById('current-playlist-title').textContent = playlist.title;
        const container = document.getElementById('playlist-videos-container');
        container.innerHTML = '<p class="view-padding">Loading videos...</p>';

        try {
            const videos = await this.getPlaylistVideos(playlist.id, 20);
            this.renderFeed('playlist-videos-container', videos, false);
        } catch (error) {
            container.innerHTML = '<p class="view-padding">Failed to load.</p>';
        }
    },

    // --- Channel Logic ---
    async importChannels() {
        const input = document.getElementById('channel-input').value;
        const statusEl = document.getElementById('import-status');
        if (!input.trim()) return;
        
        statusEl.textContent = 'Importing...';
        
        const rawHandles = input.split(/[\n,]+/).map(c => c.trim()).filter(c => c);
        
        for (let handle of rawHandles) {
            // strip @ if present for the search, or use forHandle natively if it starts with @
            let isHandle = false;
            let query = handle;
            if(handle.startsWith('@')) {
                isHandle = true;
                query = handle; // keep the @ for the API
            } else if (handle.includes('youtube.com/')) {
                // very basic extraction for demo
                const parts = handle.split('/');
                query = parts[parts.length-1];
                if(query.startsWith('@')) isHandle = true;
            }
            
            try {
                const details = await this.getChannelDetails(query, isHandle);
                if(details) {
                    const chObj = {
                        id: details.id,
                        title: details.snippet.title,
                        avatar: details.snippet.thumbnails?.default?.url,
                        uploadsId: details.contentDetails.relatedPlaylists.uploads
                    };
                    if (!this.channels.some(c => c.id === chObj.id)) {
                        this.channels.push(chObj);
                    }
                }
            } catch(e) {
                console.error("Failed to import handle:", handle);
            }
        }
        
        localStorage.setItem('tubecurate_channels', JSON.stringify(this.channels));
        localStorage.removeItem('tubecurate_feed_cache'); // Clear cache to force refresh
        this.renderChannels();
        document.getElementById('channel-input').value = '';
        statusEl.textContent = 'Saved!';
        setTimeout(() => { statusEl.textContent = ''; }, 2000);
    },

    removeChannel(index) {
        this.channels.splice(index, 1);
        localStorage.setItem('tubecurate_channels', JSON.stringify(this.channels));
        localStorage.removeItem('tubecurate_feed_cache'); // force feed update
        this.renderChannels();
    },

    renderChannels() {
        const listEl = document.getElementById('saved-channels-list');
        listEl.innerHTML = '';
        if (this.channels.length === 0) {
            listEl.innerHTML = '<p class="text-secondary" style="padding-top:1rem;">No channels saved yet.</p>';
            return;
        }
        this.channels.forEach((channel, index) => {
            const item = document.createElement('div');
            item.className = 'channel-item';
            item.innerHTML = `
                <div style="display:flex; align-items:center; gap:0.5rem; cursor:pointer;" onclick="app.openChannelView('${channel.id}')">
                    <img src="${channel.avatar}" style="width:24px; height:24px; border-radius:50%;" />
                    <span>${channel.title}</span>
                </div>
                <button class="icon-btn" onclick="app.removeChannel(${index})"><i data-lucide="trash-2"></i></button>
            `;
            listEl.appendChild(item);
        });
        if(window.lucide) window.lucide.createIcons();
    }
};

document.addEventListener('DOMContentLoaded', () => {
    app.init();
});
