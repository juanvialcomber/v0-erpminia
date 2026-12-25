'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { isStockBelowMinimum } from '@/lib/inventory-alerts';

interface StockItem {
  id: string;
  part_code: string;
  part_name: string;
  quantity_on_hand: number;
  stock_blocked?: boolean;
  stock_reference_scope?: string;
  quantity_reserved: number;
  reorder_level: number;
  unit_cost: number;
}

export function InventoryDashboard() {
  const [stock, setStock] = useState<StockItem[]>([]);
  const [alerts, setAlerts] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchInventory = async () => {
      try {
        const [stockRes, alertsRes] = await Promise.all([
          fetch('/api/bodega/stock'),
          fetch('/api/bodega/reorder-alerts'),
        ]);

        if (stockRes.ok) {
          const payload = await stockRes.json();
          const items = payload.items || payload.stock_items || [];
          setStock((items || []).slice(0, 10));
        }

        if (alertsRes.ok) {
          const payload = await alertsRes.json();
          const alertItems = payload.items_below_min_stock || [];
          setAlerts(alertItems.length);
        }
      } catch (err) {
        console.error('[v0] Inventory fetch:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchInventory();
    const interval = setInterval(fetchInventory, 60000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Total de articulos</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stock.length}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <AlertCircle className="h-4 w-4" /> Stock bajo
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600">{alerts}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <TrendingUp className="h-4 w-4" /> Disponibilidad
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">
              {stock.length > 0 ? ((stock.filter((s) => s.quantity_on_hand > 0).length / stock.length) * 100).toFixed(0) : 0}%
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Niveles de inventario</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground">Cargando...</p>
          ) : (
            <div className="space-y-3">
              {stock.map((item) => (
                <div key={item.id} className="flex items-center justify-between rounded border p-2">
                  <div>
                    <p className="text-sm font-semibold">{item.part_name}</p>
                    <p className="text-xs text-muted-foreground">{item.part_code}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-right">
                      <p className="text-sm font-semibold">{item.stock_blocked?'Bloqueado · saldo negativo':item.quantity_on_hand}</p>
                      {item.stock_reference_scope==='consolidated'?<p className="text-xs text-muted-foreground">Laudus consolidado · referencia</p>:null}
                      <p className="text-xs text-muted-foreground">Reservado: {item.quantity_reserved}</p>
                    </div>
                    {item.stock_blocked ? <Badge variant="destructive">Conciliar</Badge> : isStockBelowMinimum(item.quantity_on_hand, item.reorder_level) ? (
                      <Badge className="bg-red-600/20 text-red-700">Critico</Badge>
                    ) : (
                      <Badge className="bg-green-600/20 text-green-700">OK</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
