using System;
using System.Collections.Generic;
using System.Globalization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;

public class ActivityGrid {
    static readonly CultureInfo English = CultureInfo.InvariantCulture;
    static Brush Ink(byte r, byte g, byte b) {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }
    static readonly Brush[] Scale = {
        Ink(235,240,242), Ink(182,233,209), Ink(104,199,159), Ink(40,164,119), Ink(17,116,89)
    };
    static readonly Brush Label = Ink(96,112,128), Selected = Ink(24,38,48),
        Today = Ink(18,118,95), Focused = Ink(25,77,164);
    static readonly string[] Days = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };
    readonly Action<string> onDay;
    readonly Grid grid = new Grid { Height = 118, UseLayoutRounding = true };
    readonly ControlTemplate tile;
    // Keep the calendar mounted while a search changes. Most dates remain
    // empty, so only update the visual and automation properties that changed.
    sealed class Day {
        public Button Cell;
        public string Key, Caption;
        public int Count = -1;
        public bool Active, Today;
    }
    Day[] days;
    int currentYear, stop;

    public ActivityGrid(StackPanel host, Action<string> onDay) {
        this.onDay = onDay;
        // A transparent hit area includes the space between squares. Avoid
        // inheriting the window's much larger action-button padding.
        var root = new FrameworkElementFactory(typeof(Border));
        root.SetValue(Border.BackgroundProperty, Brushes.Transparent);
        root.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Button.BorderBrushProperty));
        root.SetValue(Border.BorderThicknessProperty, new Thickness(1));
        root.SetValue(Border.CornerRadiusProperty, new CornerRadius(3));
        root.AppendChild(new FrameworkElementFactory(typeof(ContentPresenter)));
        tile = new ControlTemplate(typeof(Button)) { VisualTree = root };
        host.Children.Add(grid);
    }

    void Place(UIElement item, int column, int row, int width = 1) {
        Grid.SetColumn(item, column);
        Grid.SetColumnSpan(item, width);
        Grid.SetRow(item, row);
        grid.Children.Add(item);
    }
    static TextBlock Caption(string text, bool month = false) {
        return new TextBlock { Text = text, Foreground = Label, FontSize = 11,
            FontWeight = month ? FontWeights.SemiBold : FontWeights.Normal,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(month ? 1 : 0,0,0,month ? 3 : 0) };
    }
    void SetStop(int index) {
        if (index == stop) return;
        if (stop >= 0) days[stop].Cell.IsTabStop = false;
        stop = index;
        days[index].Cell.IsTabStop = true;
    }
    void Navigate(object sender, KeyEventArgs e) {
        var cell = (Button)sender;
        int index = (int)cell.Tag;
        switch (e.Key) {
            case Key.Left: index -= 7; break;
            case Key.Right: index += 7; break;
            case Key.Up: index--; break;
            case Key.Down: index++; break;
            case Key.Home: index = 0; break;
            case Key.End: index = days.Length - 1; break;
            case Key.Escape: ((ToolTip)cell.ToolTip).IsOpen = false; break;
            default: return;
        }
        e.Handled = true;
        if (index >= 0 && index < days.Length) days[index].Cell.Focus();
    }

    Day CreateDay(DateTime date, int index) {
        // The entire week column remains clickable even on wide displays.
        var swatch = new Border { MaxWidth = 14, MaxHeight = 12 };
        var cell = new Button { Style = null, Template = tile, Content = swatch, Cursor = Cursors.Hand,
            Tag = index, FocusVisualStyle = null, BorderBrush = Brushes.Transparent, IsTabStop = false };
        var tip = new ToolTip { PlacementTarget = cell, Placement = PlacementMode.Top,
            Padding = new Thickness(10,6,10,6), Background = Selected, Foreground = Brushes.White,
            BorderThickness = new Thickness(0), FontSize = 12 };
        cell.ToolTip = tip;
        ToolTipService.SetInitialShowDelay(cell, 120);
        AutomationProperties.SetHelpText(cell, "Arrow keys move between days. Enter toggles the date filter.");
        string key = date.ToString("yyyy-MM-dd", English);
        cell.Click += delegate { onDay(key); };
        cell.PreviewKeyDown += Navigate;
        cell.GotKeyboardFocus += delegate {
            SetStop(index);
            cell.BorderBrush = Focused;
            if (InputManager.Current.MostRecentInputDevice is KeyboardDevice) tip.IsOpen = true;
        };
        cell.LostKeyboardFocus += delegate { cell.BorderBrush = Brushes.Transparent; tip.IsOpen = false; };
        cell.MouseEnter += delegate { if (!cell.IsKeyboardFocused) cell.BorderBrush = Selected; };
        cell.MouseLeave += delegate { if (!cell.IsKeyboardFocused) cell.BorderBrush = Brushes.Transparent; };
        return new Day { Cell = cell, Key = key, Caption = date.ToString("ddd, MMM d, yyyy", English) };
    }

    void Build(DateTime first) {
        grid.Children.Clear();
        grid.ColumnDefinitions.Clear();
        grid.RowDefinitions.Clear();
        currentYear = first.Year;
        stop = -1;
        days = new Day[DateTime.IsLeapYear(currentYear) ? 366 : 365];
        int offset = ((int)first.DayOfWeek + 6) % 7;
        int weeks = (offset + days.Length + 6) / 7;
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(32) });
        for (int i = 0; i < weeks; i++) grid.ColumnDefinitions.Add(new ColumnDefinition());
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(20) });
        for (int i = 0; i < 7; i++) {
            grid.RowDefinitions.Add(new RowDefinition());
            if (i == 0 || i == 2 || i == 4) Place(Caption(Days[i]), 0, i + 1);
        }
        for (int i = 0; i < days.Length; i++) {
            var date = first.AddDays(i);
            int week = 1 + (offset + i) / 7;
            if (date.Day == 1) Place(Caption(date.ToString("MMM", English), true), week, 0, 4);
            days[i] = CreateDay(date, i);
            Place(days[i].Cell, week, 1 + (offset + i) % 7);
        }
    }

    public void Draw(int year, IDictionary<string,int> counts, string selected) {
        var today = DateTime.Today;
        if (currentYear != year) Build(new DateTime(year, 1, 1));
        int todayIndex = today.Year == year ? today.DayOfYear - 1 : -1;
        int target = Math.Max(todayIndex, 0);
        for (int i = 0; i < days.Length; i++) {
            var day = days[i];
            int count;
            if (counts == null || !counts.TryGetValue(day.Key, out count) || count < 0) count = 0;
            bool active = day.Key == selected, now = i == todayIndex;
            if (active) target = i;
            if (day.Count == count && day.Active == active && day.Today == now) continue;
            var cell = day.Cell;
            var swatch = (Border)cell.Content;
            if (day.Count != count)
                swatch.Background = Scale[count == 0 ? 0 : count == 1 ? 1 : count < 4 ? 2 : count < 8 ? 3 : 4];
            if (day.Count != count || day.Active != active || day.Today != now) {
                swatch.BorderBrush = active ? Selected : now ? Today : count>0 ? Scale[4] : Brushes.Transparent;
                swatch.BorderThickness = new Thickness(active ? 2 : now || count>0 ? 1 : 0);
                swatch.CornerRadius = new CornerRadius(now && !active ? 6 : 2);
            }
            day.Count = count;
            day.Active = active;
            day.Today = now;
            string name = day.Caption + " · " + count +
                (count == 1 ? " event" : " events") + (now ? " · Today" : "") + (active ? " · Selected" : "");
            ((ToolTip)cell.ToolTip).Content = name;
            AutomationProperties.SetName(cell, name);
        }
        // One tab stop lets users reach the rest of the board without passing
        // through a year of buttons. A refresh keeps the current keyboard focus.
        if (!grid.IsKeyboardFocusWithin) SetStop(target);
    }
}
