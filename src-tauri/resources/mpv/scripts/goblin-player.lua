local mp = require "mp"
local utils = require "mp.utils"

local options = {
    progress_file = "",
    progress_payload_file = "",
}
local last_time = 0
local last_duration = 0

require("mp.options").read_options(options, "goblin_player")

local function format_time(seconds)
    seconds = tonumber(seconds) or 0
    if seconds < 0 then seconds = 0 end
    local total = math.floor(seconds + 0.5)
    local hours = math.floor(total / 3600)
    local minutes = math.floor((total % 3600) / 60)
    local secs = total % 60
    if hours > 0 then
        return string.format("%d:%02d:%02d", hours, minutes, secs)
    end
    return string.format("%02d:%02d", minutes, secs)
end

local function selected_track(track_type)
    local tracks = mp.get_property_native("track-list", {})
    for _, track in ipairs(tracks) do
        if track.type == track_type and track.selected then
            local title = track.title or track.lang or ("Track " .. tostring(track.id or "?"))
            return title
        end
    end
    if track_type == "sub" then
        return "Off"
    end
    return "Auto"
end

local function status()
    local title = mp.get_property("force-media-title") or mp.get_property("media-title") or "Now Playing"
    local pos = format_time(mp.get_property_number("time-pos", 0))
    local duration = format_time(mp.get_property_number("duration", 0))
    local pause = mp.get_property_bool("pause") and "Paused" or "Playing"
    local audio = selected_track("audio")
    local subs = selected_track("sub")
    mp.osd_message("Goblin Player\n" .. title .. "\n" .. pause .. "  " .. pos .. " / " .. duration .. "\nAudio: " .. audio .. "\nSubtitles: " .. subs, 3)
end

local function write_progress(reason)
    if options.progress_file == nil or options.progress_file == "" then
        return
    end

    local payload = {}
    if options.progress_payload_file ~= nil and options.progress_payload_file ~= "" then
        local payload_file = io.open(options.progress_payload_file, "r")
        if payload_file then
            payload = utils.parse_json(payload_file:read("*a")) or {}
            payload_file:close()
        end
    end

    local current_time = mp.get_property_number("time-pos", 0) or 0
    local current_duration = mp.get_property_number("duration", 0) or 0
    if current_time > 0 then last_time = current_time end
    if current_duration > 0 then last_duration = current_duration end
    payload.time = current_time > 0 and current_time or last_time
    payload.duration = current_duration > 0 and current_duration or last_duration
    payload.updatedAt = os.time() * 1000
    payload.reason = reason

    local file = io.open(options.progress_file, "w")
    if not file then
        return
    end
    file:write(utils.format_json(payload))
    file:close()
end

mp.register_event("file-loaded", function()
    mp.add_timeout(0.35, status)
    write_progress("file-loaded")
end)

mp.observe_property("pause", "bool", function(_, paused)
    if paused == nil then return end
    mp.osd_message(paused and "Goblin Player: Paused" or "Goblin Player: Playing", 1.2)
end)

mp.register_script_message("goblin-status", status)

mp.add_periodic_timer(5, function()
    write_progress("tick")
end)

mp.register_event("end-file", function()
    write_progress("end-file")
end)

mp.register_event("shutdown", function()
    write_progress("shutdown")
end)
